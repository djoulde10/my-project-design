import { describe, expect, it } from "vitest";
import { buildKeyterms, buildSegments, formatTimecode, stripTimecodes, transcriptForMinutes } from "../../supabase/functions/_shared/transcript";

const w = (text: string, start: number, speaker: string) => [
  { text, start, end: start + 0.4, type: "word", speaker_id: speaker },
  { text: " ", start: start + 0.4, end: start + 0.5, type: "spacing", speaker_id: speaker },
];

describe("meeting transcript", () => {
  const segments = buildSegments([
    ...w("La", 0, "speaker_0"), ...w("séance", 1, "speaker_0"), ...w("est", 2, "speaker_0"), ...w("ouverte.", 3, "speaker_0"),
    ...w("Merci", 872, "speaker_1"), ...w("Président.", 873, "speaker_1"),
    ...w("Passons", 880, "speaker_0"), ...w("au", 881, "speaker_0"), ...w("vote.", 882, "speaker_0"),
  ]);

  it("attributes each turn to its speaker with its start time", () => {
    expect(segments.map((s) => [s.speaker, formatTimecode(s.start), s.text])).toEqual([
      ["Intervenant 1", "00:00:00", "La séance est ouverte."],
      ["Intervenant 2", "00:14:32", "Merci Président."],
      ["Intervenant 1", "00:14:40", "Passons au vote."],
    ]);
  });

  it("gives the minutes writer the speakers without any time", () => {
    const text = transcriptForMinutes(segments);
    expect(text).toContain("Intervenant 2 : Merci Président.");
    expect(text).not.toMatch(/\d{1,2}:\d{2}/);
  });

  it("removes recording timecodes from generated minutes but keeps meeting hours", () => {
    expect(stripTimecodes("<p>[00:14:32] Le budget est adopté (14:32).</p><p>À 00:15:10, séance ouverte à 10h30 et levée à 12:45.</p>"))
      .toBe("<p>Le budget est adopté.</p><p>À, séance ouverte à 10h30 et levée à 12:45.</p>");
  });

  it("keeps only names the recogniser accepts, without duplicates", () => {
    expect(buildKeyterms(["Mamadou Djouldé Bah", " mamadou djouldé bah ", null, "A", "Mamadou Djoulde1000", "Examen et approbation du budget annuel de maintenance", "x".repeat(50)]))
      .toEqual(["Mamadou Djouldé Bah"]);
  });
});
