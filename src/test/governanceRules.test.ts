import { describe, expect, it } from "vitest";
import { carriesProxy, eligibleProxyHolders, proxySummary } from "@/lib/proxies";
import { snippetParts } from "@/lib/documentIndex";
import { reminderDue } from "../../supabase/functions/_shared/reminders";
import { documentKind, hasReadableText, normalizeDocumentText } from "../../supabase/functions/_shared/documentText";

const row = (member_id: string, is_present: boolean | null = null, proxy_member_id: string | null = null) => ({ member_id, is_present, proxy_member_id });

describe("procurations", () => {
  it("un membre absent représenté par un présent ajoute une voix à son mandataire", () => {
    const summary = proxySummary([row("a", true), row("b", false, "a"), row("c", false)]);
    expect(summary).toMatchObject({ present: 1, represented: 1, absent: 1, votes: 2 });
    expect(summary.votesByMember.a).toBe(2);
  });

  it("une procuration donnée à un absent n'apporte aucune voix", () => {
    expect(proxySummary([row("a", false), row("b", false, "a")])).toMatchObject({ present: 0, represented: 0, absent: 2, votes: 0 });
  });

  it("chaque membre ne porte qu'une seule procuration", () => {
    const rows = [row("a", true), row("b", false, "a"), row("c", false), row("d", true)];
    expect(eligibleProxyHolders(rows, "c")).toEqual(["d"]);
  });

  it("un membre qui a donné procuration ne peut pas en recevoir, ni soi-même", () => {
    const rows = [row("a"), row("b", false, "a"), row("c")];
    expect(eligibleProxyHolders(rows, "c")).toEqual([]);
    expect(eligibleProxyHolders(rows, "b")).toEqual(["a", "c"]);
    expect(carriesProxy(rows, "a")).toBe(true);
    expect(carriesProxy(rows, "c")).toBe(false);
  });
});

describe("rappels de séance", () => {
  const session = new Date("2027-03-18T09:00:00Z");
  it("part 3 jours avant et la veille, et aucun autre jour", () => {
    expect(reminderDue(session, new Date("2027-03-15T07:12:00Z"))).toBe("j3");
    expect(reminderDue(session, new Date("2027-03-17T07:12:00Z"))).toBe("j1");
    for (const other of ["2027-03-11", "2027-03-14", "2027-03-16", "2027-03-18"]) {
      expect(reminderDue(session, new Date(`${other}T07:12:00Z`))).toBeNull();
    }
  });

  it("ne part jamais pour une séance passée", () => {
    expect(reminderDue(session, new Date("2027-03-19T07:12:00Z"))).toBeNull();
  });
});

describe("contenu des documents", () => {
  it("reconnaît les formats lus et écarte les autres", () => {
    expect(documentKind("c/s/rapport.PDF")).toBe("pdf");
    expect(documentKind("c/s/note.docx")).toBe("docx");
    expect(documentKind("c/s/scan.jpeg")).toBe("image");
    expect(documentKind("c/s/tableau.xlsx")).toBe("unsupported");
  });

  it("un scan sans couche de texte n'est pas considéré comme lisible", () => {
    expect(hasReadableText(" \n . - 12 ")).toBe(false);
    expect(hasReadableText("Rapport financier du troisième trimestre 2026")).toBe(true);
  });

  it("retire les caractères que la base refuse", () => {
    expect(normalizeDocumentText("Budget\u0000  annuel\n\n\n\nFin")).toBe("Budget annuel\n\nFin");
  });

  it("découpe l'extrait autour des mots trouvés", () => {
    expect(snippetParts("le [[budget]] annuel")).toEqual([
      { text: "le ", match: false }, { text: "budget", match: true }, { text: " annuel", match: false },
    ]);
  });
});
