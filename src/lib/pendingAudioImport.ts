// A recording that is already stored but whose minutes were not produced yet
// (the page was closed, the phone switched app, the network dropped). Kept on
// the device so the user can resume without sending the file again.
export type PendingAudioImport = {
  path: string;
  title: string;
  sessionId: string;
  templateId: string;
  language: string;
  mode: "professionnel" | "simplifie";
  savedAt: number;
};

const KEY = "pending-audio-import";
export const PENDING_IMPORT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function savePendingImport(job: PendingAudioImport) {
  try { localStorage.setItem(KEY, JSON.stringify(job)); } catch { /* storage unavailable */ }
}

export function clearPendingImport() {
  try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}

/** The stored job when it belongs to this organisation and is recent enough. */
export function readPendingImport(companyId: string | null, now = Date.now()): PendingAudioImport | null {
  if (!companyId) return null;
  try {
    const job = JSON.parse(localStorage.getItem(KEY) ?? "null") as PendingAudioImport | null;
    if (!job || typeof job.path !== "string" || typeof job.title !== "string") return null;
    if (!job.path.startsWith(`${companyId}/`)) return null;
    if (!(now - job.savedAt < PENDING_IMPORT_MAX_AGE_MS)) return null;
    return job;
  } catch {
    return null;
  }
}
