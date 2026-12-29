import { allRows } from "@/lib/paginatedRows";
import { supabase } from "@/integrations/supabase/client";
import { buildMinuteFile } from "@/lib/minuteExport";
import { appendPdf, htmlToPlainText, numberPages, PageWriter, pdfBlob } from "@/lib/pdfPages";

export interface FiscalYearData {
  sessions: any[];
  minutes: any[];
  decisions: any[];
}

const day = (value: string | null | undefined) => (value ? new Date(value).toLocaleDateString("fr-FR") : "—");
const SESSION_STATUS: Record<string, string> = { brouillon: "Brouillon", validee: "Validée", tenue: "Tenue", cloturee: "Clôturée", archivee: "Archivée" };
const PV_STATUS: Record<string, string> = { brouillon: "Brouillon", en_attente_validation: "En attente", valide: "Validé" };

/** Sessions held in a calendar year with their minutes and resolutions, as the signed-in user may read them. */
export async function fetchFiscalYearData(year: number): Promise<FiscalYearData> {
  const sessions = await allRows((from, to) => supabase
    .from("sessions").select("id, title, session_date, status, numero_session, organs(name, type)")
    .gte("session_date", `${year}-01-01T00:00:00Z`).lt("session_date", `${year + 1}-01-01T00:00:00Z`)
    .order("session_date").order("id").range(from, to));
  const ids = (sessions ?? []).map((s) => s.id);
  if (ids.length === 0) return { sessions: [], minutes: [], decisions: [] };
  const [minutesRes, decisionsRes] = await Promise.all([
    allRows((from, to) => supabase.from("minutes").select("id, session_id, content, pv_status, validated_at, is_published").in("session_id", ids).order("id").range(from, to)),
    allRows((from, to) => supabase.from("decisions").select("id, session_id, numero_decision, texte, statut, vote_pour, vote_contre, vote_abstention, date_effet, created_at")
      .in("session_id", ids).order("created_at").order("id").range(from, to)),
  ]);
  return { sessions: sessions ?? [], minutes: minutesRes, decisions: decisionsRes };
}

/** Annual register: sessions of the year, numbered resolutions, then every validated set of minutes. */
export async function buildAnnualRegister(year: number, organisation: string, data: FiscalYearData, closedOn?: string | null) {
  const writer = await PageWriter.create();
  const { doc } = writer;
  const sessionOf = new Map(data.sessions.map((s) => [s.id, s]));
  const minuteOf = new Map(data.minutes.map((m) => [m.session_id, m]));

  writer.gap(170);
  writer.muted(organisation.toUpperCase(), { align: "center", size: 11 });
  writer.gap(14);
  writer.text("Registre des délibérations", { size: 26, bold: true, align: "center", gap: 12 });
  writer.text(`Exercice ${year}`, { size: 18, align: "center", gap: 30 });
  writer.muted(closedOn ? `Exercice clôturé le ${day(closedOn)}` : "Exercice non clôturé — document provisoire", { align: "center", size: 11 });
  writer.muted(`Édité le ${day(new Date().toISOString())}`, { align: "center" });

  writer.newPage();
  writer.heading("Séances de l'exercice", 17);
  const sessionShares = [0.06, 0.14, 0.2, 0.36, 0.12, 0.12];
  writer.row(["N°", "Date", "Organe", "Séance", "Statut", "PV"], sessionShares, { bold: true });
  data.sessions.forEach((s, index) => writer.row([
    String(index + 1), day(s.session_date), s.organs?.name ?? "—", s.title,
    SESSION_STATUS[s.status] ?? s.status, PV_STATUS[minuteOf.get(s.id)?.pv_status] ?? "Aucun",
  ], sessionShares));
  if (data.sessions.length === 0) writer.muted("Aucune séance sur cet exercice.");

  writer.gap(18);
  writer.heading("Registre des résolutions", 17);
  if (data.decisions.length === 0) writer.muted("Aucune résolution sur cet exercice.");
  data.decisions.forEach((d, index) => {
    const session = sessionOf.get(d.session_id);
    writer.gap(4);
    writer.text(`${index + 1}. ${d.numero_decision ?? "Résolution"} — ${session?.title ?? ""} (${day(session?.session_date)})`, { bold: true, gap: 2 });
    writer.text(htmlToPlainText(d.texte), { indent: 14, gap: 2 });
    writer.muted(`Statut : ${d.statut ?? "—"} · Pour ${d.vote_pour ?? 0} · Contre ${d.vote_contre ?? 0} · Abstention ${d.vote_abstention ?? 0}`, { indent: 14 });
  });

  let minutesIncluded = 0;
  let minutesUnreadable = 0;
  for (const session of data.sessions) {
    const minute = minuteOf.get(session.id);
    if (!minute?.content || minute.pv_status !== "valide") continue;
    const before = doc.getPageCount();
    writer.newPage();
    writer.gap(260);
    writer.muted(`Procès-verbal ${minutesIncluded + 1}`, { align: "center", size: 11 });
    writer.text(session.title, { size: 18, bold: true, align: "center", gap: 10 });
    writer.muted(`${session.organs?.name ?? ""} — ${day(session.session_date)}`, { align: "center", size: 11 });
    const { blob } = await buildMinuteFile(minute.content, "pdf");
    if (await appendPdf(doc, await blob.arrayBuffer())) minutesIncluded++;
    else {
      while (doc.getPageCount() > before) doc.removePage(doc.getPageCount() - 1);
      minutesUnreadable++;
    }
  }

  await numberPages(doc, `${organisation} — Registre ${year}`);
  return { blob: await pdfBlob(doc), minutesIncluded, minutesUnreadable };
}
