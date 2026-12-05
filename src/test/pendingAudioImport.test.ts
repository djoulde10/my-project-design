import { beforeEach, describe, expect, it } from "vitest";
import { clearPendingImport, PENDING_IMPORT_MAX_AGE_MS, readPendingImport, savePendingImport, type PendingAudioImport } from "@/lib/pendingAudioImport";

const job: PendingAudioImport = {
  path: "org-1/123_ca.m4a", title: "CA", sessionId: "", templateId: "", language: "fra", mode: "professionnel", savedAt: 1000,
};

describe("interrupted audio import", () => {
  beforeEach(() => localStorage.clear());

  it("is offered again to the same organisation", () => {
    savePendingImport(job);
    expect(readPendingImport("org-1", 2000)).toEqual(job);
  });

  it("is never offered to another organisation or without one", () => {
    savePendingImport(job);
    expect(readPendingImport("org-2", 2000)).toBeNull();
    expect(readPendingImport(null, 2000)).toBeNull();
  });

  it("expires after a week and disappears once cleared", () => {
    savePendingImport(job);
    expect(readPendingImport("org-1", 1000 + PENDING_IMPORT_MAX_AGE_MS)).toBeNull();
    clearPendingImport();
    expect(readPendingImport("org-1", 2000)).toBeNull();
  });

  it("ignores unreadable content", () => {
    localStorage.setItem("pending-audio-import", "{oops");
    expect(readPendingImport("org-1")).toBeNull();
  });
});
