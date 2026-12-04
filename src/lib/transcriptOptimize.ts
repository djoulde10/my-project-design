// Splits a detailed transcript into batches for the correction service and
// puts the corrected turns and identified voices back together.

export interface DetailedSegment {
  speaker: string;
  timecode: string;
  text: string;
}

export interface BatchSegment {
  index: number;
  speaker: string;
  text: string;
}

export interface BatchResult {
  segments: { index: number; text: string }[];
  speakers: { label: string; name: string }[];
}

const MAX_BATCH_CHARS = 6000;
const MAX_BATCH_TURNS = 60;

/** Consecutive turns grouped so each request stays short enough to answer quickly. */
export function chunkSegments(segments: DetailedSegment[], maxChars = MAX_BATCH_CHARS): BatchSegment[][] {
  const batches: BatchSegment[][] = [];
  let current: BatchSegment[] = [];
  let size = 0;
  segments.forEach((segment, index) => {
    if (current.length > 0 && (size + segment.text.length > maxChars || current.length >= MAX_BATCH_TURNS)) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push({ index, speaker: segment.speaker, text: segment.text });
    size += segment.text.length;
  });
  if (current.length > 0) batches.push(current);
  return batches;
}

/** A voice gets a name only when every batch that named it agrees. */
export function mergeSpeakerNames(results: BatchResult[]): Record<string, string> {
  const names: Record<string, string> = {};
  const disputed = new Set<string>();
  for (const result of results) {
    for (const { label, name } of result.speakers) {
      if (names[label] && names[label] !== name) disputed.add(label);
      names[label] ??= name;
    }
  }
  disputed.forEach((label) => delete names[label]);
  return names;
}

/** Corrected text and real names applied to the original turns; times never change. */
export function applyOptimization(segments: DetailedSegment[], results: BatchResult[]): DetailedSegment[] {
  const texts = new Map<number, string>();
  results.forEach((result) => result.segments.forEach((s) => texts.set(s.index, s.text)));
  const names = mergeSpeakerNames(results);
  return segments.map((segment, index) => ({
    ...segment,
    speaker: names[segment.speaker] ?? segment.speaker,
    text: texts.get(index) ?? segment.text,
  }));
}

/** Text handed to the minutes writer: who said what, never when. */
export function dialogueFromSegments(segments: DetailedSegment[]): string {
  return segments.map((s) => `${s.speaker} : ${s.text}`).join("\n\n");
}
