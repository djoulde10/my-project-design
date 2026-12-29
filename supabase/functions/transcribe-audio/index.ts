import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { z } from "npm:zod@3";
import { isTenantFilePath } from "../_shared/securityInputs.ts";
import { buildKeyterms, buildSegments, formatTimecode, transcriptForMinutes } from "../_shared/transcript.ts";
import { isActiveAccount } from "../_shared/activeAccount.ts";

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

const LanguageSchema = z.enum(["fra", "eng"]).default("fra");
const MAX_DIRECT_BYTES = 200 * 1024 * 1024;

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
    if (!(await isActiveAccount(supabase))) return json({ error: "Compte ou organisation suspendu" }, 403);

    const ELEVENLABS_API_KEY = Deno.env.get("ELEVENLABS_API_KEY");
    if (!ELEVENLABS_API_KEY) throw new Error("ELEVENLABS_API_KEY is not configured");

    // Two request shapes: JSON naming a stored recording (current screens), or
    // the recording itself as a form upload (screens published before the change).
    let path: string | null = null;
    let directFile: File | null = null;
    let language_code: "fra" | "eng" = "fra";
    let session_id: string | null | undefined = null;

    if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      const form = await req.formData().catch(() => null);
      const audio = form?.get("audio");
      const lang = LanguageSchema.safeParse(form?.get("language_code") ?? undefined);
      if (!(audio instanceof File) || audio.size === 0 || audio.size > MAX_DIRECT_BYTES || !lang.success) {
        return json({ error: "Fichier audio invalide" }, 400);
      }
      directFile = audio;
      language_code = lang.data;
    } else {
      const parsed = BodySchema.safeParse(await req.json().catch(() => null));
      if (!parsed.success) return json({ error: "Demande de transcription invalide", fields: parsed.error.flatten().fieldErrors }, 400);
      ({ path, language_code, session_id } = parsed.data);

      // The recording must sit in the caller's own company folder.
      const { data: profile } = await supabase.from("profiles").select("company_id").eq("id", claimsData.claims.sub).maybeSingle();
      if (!isTenantFilePath(path, profile?.company_id)) return json({ error: "Fichier audio inaccessible" }, 403);
    }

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

    const callProvider = (source: { url: string } | { file: Blob; name: string }) => {
      const form = new FormData();
      if ("url" in source) form.append("cloud_storage_url", source.url);
      else form.append("file", source.file, source.name);
      form.append("model_id", "scribe_v2");
      form.append("language_code", language_code);
      form.append("diarize", "true");
      form.append("tag_audio_events", "false");
      form.append("timestamps_granularity", "word");
      for (const term of keyterms) form.append("keyterms", term);
      return fetch("https://api.elevenlabs.io/v1/speech-to-text", {
        method: "POST",
        headers: { "xi-api-key": ELEVENLABS_API_KEY },
        body: form,
      });
    };

    let response: Response | null = null;
    if (directFile) {
      response = await callProvider({ file: directFile, name: directFile.name || "audio" });
    } else if (path) {
      // First choice: the provider downloads the recording itself through a
      // short-lived link created with the caller's rights, so long meetings
      // never transit through this function.
      const { data: signed, error: signError } = await supabase.storage.from("meeting-audio").createSignedUrl(path, 3600);
      if (signError) console.error("meeting-audio link error:", signError.message);
      if (signed?.signedUrl?.startsWith("https://")) {
        response = await callProvider({ url: signed.signedUrl });
        if (!response.ok && response.status !== 429) {
          console.error("ElevenLabs STT (link) error:", response.status, (await response.text()).slice(0, 500));
          response = null;
        }
      }
      // Fallback: the link could not be created or the provider could not use
      // it, so the recording is read with the caller's rights and sent as a file.
      if (!response) {
        const { data: blob, error: downloadError } = await supabase.storage.from("meeting-audio").download(path);
        if (downloadError || !blob) {
          console.error("meeting-audio download error:", downloadError?.message);
          return json({ error: "Fichier audio introuvable" }, 404);
        }
        response = await callProvider({ file: blob, name: path.split("/").pop() || "audio" });
      }
    }
    if (!response) return json({ error: "Fichier audio introuvable" }, 404);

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
