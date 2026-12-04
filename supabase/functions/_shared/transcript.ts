// Dependency-free helpers that turn the speech-to-text word list into speaker
// turns, and keep recording timecodes out of generated minutes.

export interface SttWord {
  text: string;
  start?: number;
  end?: number;
  type?: string;
  speaker_id?: string | null;
}

export interface TranscriptSegment {
  speaker: string;
  start: number;
  end: number;
  text: string;
}

const MAX_TURN_SECONDS = 60;

/** "speaker_0" -> "Intervenant 1". */
export function speakerLabel(speakerId: string | null | undefined): string {
  const match = /(\d+)$/.exec(speakerId ?? "");
  return `Intervenant ${match ? Number(match[1]) + 1 : 1}`;
}

/** Seconds -> "hh:mm:ss". */
export function formatTimecode(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const part = (n: number) => String(n).padStart(2, "0");
  return `${part(Math.floor(total / 3600))}:${part(Math.floor((total % 3600) / 60))}:${part(total % 60)}`;
}

/** One segment per speaker turn; a long monologue is cut at a sentence end. */
export function buildSegments(words: SttWord[]): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  let current: TranscriptSegment | null = null;
  let currentId: string | null = null;
  for (const word of words) {
    if (word.type === "audio_event") continue;
    const id = word.speaker_id ?? currentId ?? "speaker_0";
    const start = word.start ?? current?.end ?? 0;
    const sentenceEnded = current !== null && /[.!?…]\s*$/.test(current.text);
    const tooLong = current !== null && sentenceEnded && start - current.start >= MAX_TURN_SECONDS;
    if (!current || id !== currentId || tooLong) {
      if (word.type === "spacing") continue;
      current = { speaker: speakerLabel(id), start, end: word.end ?? start, text: "" };
      currentId = id;
      segments.push(current);
    }
    current.text += word.text;
    current.end = word.end ?? current.end;
  }
  return segments
    .map((s) => ({ ...s, text: s.text.replace(/\s+/g, " ").trim() }))
    .filter((s) => s.text.length > 0);
}

/** Text handed to the minutes writer: who said what, never when. */
export function transcriptForMinutes(segments: TranscriptSegment[]): string {
  return segments.map((s) => `${s.speaker} : ${s.text}`).join("\n\n");
}

/** Names and terms the recogniser should favour (provider limits: 100 terms, under 50 characters, 5 words). */
export function buildKeyterms(candidates: (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const raw of candidates) {
    const term = (raw ?? "").replace(/\s+/g, " ").trim();
    if (term.length < 2 || term.length >= 50 || term.split(" ").length > 5) continue;
    // A login-like entry ("Djoulde1000") would be forced over the name really spoken.
    if (/\p{L}\d|\d\p{L}/u.test(term)) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
    if (terms.length === 100) break;
  }
  return terms;
}

/** Removes recording timecodes ("[00:14:32]", "(14:32)", "00:14:32") from generated minutes. */
export function stripTimecodes(content: string): string {
  return content
    .replace(/>\s*[\[(]\s*\d{1,2}:\d{2}(?::\d{2})?\s*[\])]\s*/g, ">")
    .replace(/\s?[\[(]\s*\d{1,2}:\d{2}(?::\d{2})?\s*[\])]/g, "")
    .replace(/\s?\b\d{1,2}:\d{2}:\d{2}\b/g, "")
    .replace(/ {2,}/g, " ");
}

/** Governance vocabulary the correction pass may restore when the recogniser wrote a sound-alike. */
export const GOVERNANCE_TERMS = [
  "Conseil d'Administration", "CA", "PCA", "Président du Conseil d'Administration", "DG", "Directeur Général",
  "DGA", "Directeur Général Adjoint", "Comité d'Audit", "Comité de Direction", "Assemblée Générale", "AGO", "AGE",
  "quorum", "quitus", "procès-verbal", "PV", "ordre du jour", "résolution", "délibération", "délibéré",
  "unanimité", "abstention", "procuration", "mandat", "administrateur", "commissaire aux comptes", "CAC",
  "OHADA", "SYSCOHADA", "états financiers", "bilan", "compte de résultat", "dividende", "budget", "exercice",
  "appel d'offres", "adjudication", "passation de marchés", "plan stratégique", "conflit d'intérêts",
];

const foldText = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const longWords = (value: string) => foldText(value).match(/[a-z0-9]{4,}/g) ?? [];

/**
 * A corrected turn is kept only when it is still the same speech: about the same
 * length, and at most a quarter of its words (three for a short turn) are new.
 * Anything else is treated as a rewrite and the original stays.
 */
export function acceptCorrection(original: string, corrected: string): boolean {
  const next = corrected.replace(/\s+/g, " ").trim();
  if (!next) return false;
  if (/\d{1,2}:\d{2}:\d{2}/.test(next) && !/\d{1,2}:\d{2}:\d{2}/.test(original)) return false;
  const drift = Math.abs(next.length - original.length);
  if (drift > Math.max(20, original.length * 0.25)) return false;
  const known = new Set(longWords(original));
  const words = longWords(next);
  const added = words.filter((word) => !known.has(word)).length;
  return added <= Math.max(3, Math.floor(words.length * 0.25));
}

/** The directory spelling of a name the correction pass proposed, or null when nobody bears it. */
export function matchKnownMember(name: string | null | undefined, knownNames: string[]): string | null {
  const wanted = foldText(name ?? "").replace(/\s+/g, " ").trim();
  if (wanted.length < 3) return null;
  return knownNames.find((known) => foldText(known).replace(/\s+/g, " ").trim() === wanted) ?? null;
}
