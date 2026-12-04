import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { z } from "npm:zod@3";
import { isTenantFilePath } from "../_shared/securityInputs.ts";
import { buildKeyterms, buildSegments, formatTimecode, transcriptForMinutes } from "../_shared/transcript.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const BodySchema = z.object({
  path: z.string().min(3).max(500),
  language_code: z.enum(["fra", "eng"]).default("fra"),
  session_id: z.string().uuid().optional().nullable(),
});

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const token = authHeader.replace("Bearer ", "");
    const { data: claimsData, error: claimsError } = await supabase.auth.getClaims(token);
    if (claimsError || !claimsData?.claims || claimsData.claims.role !== "authenticated" || !claimsData.claims.sub) {
      return json({ error: "Unauthorized" }, 401);
    }

    const parsed = BodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: parsed.error.flatten().fieldErrors }, 400);
    const { path, language_code, session_id } = parsed.data;

    const ELEVENLABS_API_KEY = Deno.env.get("ELEVENLABS_API_KEY");
    if (!ELEVENLABS_API_KEY) throw new Error("ELEVENLABS_API_KEY is not configured");

    // The recording must sit in the caller's own company folder.
    const { data: profile } = await supabase.from("profiles").select("company_id").eq("id", claimsData.claims.sub).maybeSingle();
    if (!isTenantFilePath(path, profile?.company_id)) return json({ error: "Fichier audio inaccessible" }, 403);

    // The provider downloads the recording itself through a short-lived link, so
    // long meetings never transit through this function. Storage rules apply to
    // the caller when the link is created.
    const { data: signed, error: signError } = await supabase.storage.from("meeting-audio").createSignedUrl(path, 3600);
    if (signError || !signed?.signedUrl) return json({ error: "Fichier audio introuvable" }, 404);

    // Names the recogniser should spell correctly: members, and short agenda titles.
    const [membersRes, agendaRes] = await Promise.all([
      supabase.from("members_directory").select("full_name, organisation").eq("is_active", true).limit(200),
      session_id
        ? supabase.from("agenda_items").select("title").eq("session_id", session_id).limit(50)
        : Promise.resolve({ data: [] as { title: string }[] }),
    ]);
    const members = membersRes.data ?? [];
    const keyterms = buildKeyterms([
      ...members.map((m) => m.full_name),
      ...members.map((m) => m.organisation),
      ...(agendaRes.data ?? []).map((a) => a.title),
    ]);

    const apiFormData = new FormData();
    apiFormData.append("cloud_storage_url", signed.signedUrl);
    apiFormData.append("model_id", "scribe_v2");
    apiFormData.append("language_code", language_code);
    apiFormData.append("diarize", "true");
    apiFormData.append("tag_audio_events", "false");
    apiFormData.append("timestamps_granularity", "word");
    for (const term of keyterms) apiFormData.append("keyterms", term);

    const response = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
      method: "POST",
      headers: { "xi-api-key": ELEVENLABS_API_KEY },
      body: apiFormData,
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("ElevenLabs STT error:", response.status, errorText.slice(0, 500));
      if (response.status === 429) return json({ error: "Trop de demandes en cours, réessayez dans un instant." }, 429);
      return json({ error: "Le service de transcription a refusé la demande.", status: response.status }, 502);
    }

    const transcription = await response.json();
    const segments = buildSegments(Array.isArray(transcription.words) ? transcription.words : []);

    return json({
      text: transcription.text ?? "",
      segments: segments.map((s) => ({ ...s, timecode: formatTimecode(s.start) })),
      dialogue: transcriptForMinutes(segments),
      speakers: new Set(segments.map((s) => s.speaker)).size,
      duration: transcription.audio_duration_secs ?? segments.at(-1)?.end ?? 0,
    });
  } catch (e) {
    console.error("transcribe-audio error:", e);
    return json({ error: e instanceof Error ? e.message : "Unknown error" }, 500);
  }
});
