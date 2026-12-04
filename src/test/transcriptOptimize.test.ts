import { describe, expect, it } from "vitest";
import { acceptCorrection, matchKnownMember } from "../../supabase/functions/_shared/transcript";
import { applyOptimization, chunkSegments, dialogueFromSegments, mergeSpeakerNames } from "@/lib/transcriptOptimize";

describe("transcript optimisation", () => {
  it("keeps a correction that only fixes misheard words", () => {
    expect(acceptCorrection(
      "Le pécéa donne le quitus aux administrateurs de aider j'ai pour l'exercice.",
      "Le PCA donne le quitus aux administrateurs de EDG pour l'exercice.",
    )).toBe(true);
  });

  it("refuses a correction that adds or removes what was said", () => {
    const original = "Nous passons au vote de la résolution numéro deux.";
    expect(acceptCorrection(original, `${original} Elle est adoptée à l'unanimité par les neuf administrateurs présents.`)).toBe(false);
    expect(acceptCorrection("Le budget de douze milliards est rejeté par le conseil après un long débat sur les investissements.", "Budget rejeté.")).toBe(false);
    expect(acceptCorrection(original, "")).toBe(false);
  });

  it("names a voice only after a member of the directory", () => {
    const directory = ["Mamadou Djouldé Bah", "Aïssatou Diallo"];
    expect(matchKnownMember("mamadou djoulde bah", directory)).toBe("Mamadou Djouldé Bah");
    expect(matchKnownMember("Jean Dupont", directory)).toBeNull();
  });

  it("leaves a voice unnamed when two batches disagree", () => {
    expect(mergeSpeakerNames([
      { segments: [], speakers: [{ label: "Intervenant 1", name: "Aïssatou Diallo" }, { label: "Intervenant 2", name: "Mamadou Bah" }] },
      { segments: [], speakers: [{ label: "Intervenant 2", name: "Ibrahima Sow" }] },
    ])).toEqual({ "Intervenant 1": "Aïssatou Diallo" });
  });

  const segments = [
    { speaker: "Intervenant 1", timecode: "00:00:00", text: "La séance est ouverte." },
    { speaker: "Intervenant 2", timecode: "00:14:32", text: "Merci président." },
  ];

  it("applies corrections without touching the times, and keeps untouched turns", () => {
    const result = applyOptimization(segments, [
      { segments: [{ index: 1, text: "Merci, Président." }], speakers: [{ label: "Intervenant 1", name: "Aïssatou Diallo" }] },
    ]);
    expect(result).toEqual([
      { speaker: "Aïssatou Diallo", timecode: "00:00:00", text: "La séance est ouverte." },
      { speaker: "Intervenant 2", timecode: "00:14:32", text: "Merci, Président." },
    ]);
  });

  it("gives the minutes writer the optimised text without any time", () => {
    expect(dialogueFromSegments(segments)).not.toMatch(/\d{1,2}:\d{2}/);
  });

  it("splits a long meeting into batches that cover every turn once", () => {
    const long = Array.from({ length: 50 }, (_, i) => ({ speaker: "Intervenant 1", timecode: "00:00:00", text: "x".repeat(500) + i }));
    const batches = chunkSegments(long);
    expect(batches.length).toBeGreaterThan(1);
    expect(batches.flat().map((s) => s.index)).toEqual(long.map((_, i) => i));
    batches.forEach((batch) => expect(batch.reduce((n, s) => n + s.text.length, 0)).toBeLessThanOrEqual(6000));
  });
});
