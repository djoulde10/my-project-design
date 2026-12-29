import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { resolveAppUrl, resolveEmailTarget } from "../_shared/providers.ts";
import { reminderDue, reminderLabel, type ReminderKind } from "../_shared/reminders.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const esc = (value: unknown) =>
  String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const MAX_PER_RUN = 300;

// Called once a day by the scheduler only; it holds no user session.
Deno.serve(async (req) => {
  const denied = authenticateCronRequest(req);
  if (denied) return denied;

  try {
    const emailTarget = resolveEmailTarget((name) => Deno.env.get(name));
    if (!emailTarget) return json({ error: "Email service not configured" }, 500);
    const appUrl = resolveAppUrl((name) => Deno.env.get(name));
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const now = new Date();
    const horizon = new Date(now.getTime() + 5 * 86_400_000);
    const { data: sessions, error } = await admin
      .from("sessions")
      .select("id, title, session_date, location, organs(name), companies(nom, statut, suspended_at)")
      .eq("is_published", true).eq("status", "validee")
      .gt("session_date", now.toISOString()).lt("session_date", horizon.toISOString());
    if (error) throw new Error(error.message);

    // deno-lint-ignore no-explicit-any
    const due = new Map<string, { session: any; kind: ReminderKind }>();
    // deno-lint-ignore no-explicit-any
    for (const session of (sessions ?? []) as any[]) {
      const company = session.companies;
      if (!company || company.suspended_at || (company.statut ?? "actif") !== "actif") continue;
      const kind = reminderDue(new Date(session.session_date), now);
      if (kind) due.set(session.id, { session, kind });
    }
    if (due.size === 0) return json({ sent: 0, failed: 0 });

    // Only people who were actually convened are reminded.
    const { data: recipients, error: recipientsError } = await admin
      .from("convocation_views")
      .select("session_id, member_id, email, token")
      .in("session_id", [...due.keys()]).eq("email_status", "sent").not("member_id", "is", null)
      .limit(MAX_PER_RUN);
    if (recipientsError) throw new Error(recipientsError.message);

    let sent = 0;
    let failed = 0;
    for (const recipient of recipients ?? []) {
      const { session, kind } = due.get(recipient.session_id)!;
      // The log row is taken first: a second run, or a second copy of this one, finds it and skips.
      const { data: claim, error: claimError } = await admin.from("session_reminders")
        .insert({ session_id: session.id, member_id: recipient.member_id, kind, email: recipient.email })
        .select("id").maybeSingle();
      if (claimError || !claim) continue;

      const when = new Date(session.session_date).toLocaleDateString("fr-FR", {
        weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC",
      });
      const link = `${appUrl}/convocation/${encodeURIComponent(recipient.token)}`;
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#f4f6f9;font-family:'Segoe UI',Tahoma,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="padding:40px 20px;"><tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;overflow:hidden;">
<tr><td style="background:#1e3a5f;padding:24px 32px;">
<h1 style="color:#f5c542;margin:0;font-size:20px;">${esc(session.companies?.nom || "GrigraBoard")}</h1>
<p style="color:rgba(255,255,255,.7);margin:4px 0 0;font-size:12px;">Rappel de séance</p></td></tr>
<tr><td style="padding:32px;">
<p style="color:#c2410c;font-weight:600;margin:0 0 12px;">La séance a lieu ${esc(reminderLabel(kind))}.</p>
<h2 style="color:#1e3a5f;margin:0 0 12px;font-size:18px;">${esc(session.title)}</h2>
<p style="color:#4a5568;margin:0 0 8px;font-size:14px;"><strong>Organe :</strong> ${esc(session.organs?.name || "—")}</p>
<p style="color:#4a5568;margin:0 0 8px;font-size:14px;"><strong>Date :</strong> ${esc(when)} (GMT)</p>
${session.location ? `<p style="color:#4a5568;margin:0 0 8px;font-size:14px;"><strong>Lieu :</strong> ${esc(session.location)}</p>` : ""}
<p style="color:#4a5568;margin:24px 0;font-size:14px;line-height:1.6;">Retrouvez la convocation, l'ordre du jour et les documents de la séance en ligne.</p>
<table cellpadding="0" cellspacing="0"><tr><td style="background:#1e3a5f;border-radius:8px;padding:14px 28px;">
<a href="${esc(link)}" style="color:#fff;text-decoration:none;font-size:14px;font-weight:600;">Voir la convocation</a></td></tr></table>
<p style="color:#94a3b8;margin:24px 0 0;font-size:12px;">Ce lien est personnel. Ne le partagez pas.</p></td></tr>
<tr><td style="background:#f8fafc;padding:20px 32px;border-top:1px solid #e2e8f0;">
<p style="color:#94a3b8;margin:0;font-size:11px;text-align:center;">E-mail automatique — ne pas répondre.</p></td></tr>
</table></td></tr></table></body></html>`;

      let failure: string | null = null;
      try {
        const response = await fetch(emailTarget.url, {
          method: "POST",
          headers: emailTarget.headers,
          body: JSON.stringify({
            from: emailTarget.from, to: [recipient.email], html,
            subject: `Rappel : ${session.title} — ${kind === "j1" ? "demain" : "dans 3 jours"}`,
          }),
        });
        if (!response.ok) failure = `${response.status}: ${(await response.text()).slice(0, 200)}`;
      } catch (sendError) {
        failure = sendError instanceof Error ? sendError.message.slice(0, 200) : "Erreur d'envoi";
      }
      if (failure) {
        failed++;
        await admin.from("session_reminders").update({ status: "failed", error_message: failure }).eq("id", claim.id);
      } else sent++;
    }
    return json({ sent, failed });
  } catch (e) {
    console.error("send-session-reminders error:", e);
    return json({ error: "Les rappels n'ont pas pu être envoyés." }, 500);
  }
});
