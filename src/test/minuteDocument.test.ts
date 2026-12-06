import { describe, expect, it } from "vitest";
import { minuteImages, minuteToPlainText, parseMinuteHtml } from "@/lib/minuteDocument";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

describe("minutes read for file exports", () => {
  it("keeps the header picture, its side and its size at the top of the document", () => {
    const blocks = parseMinuteHtml(`<p style="text-align:center"><img src="${PNG}" alt="En-tête" width="680" data-alignment="center" style="max-width:100%;height:auto"></p><h1 style="text-align:center">PROCÈS-VERBAL</h1>`);
    expect(blocks[0]).toMatchObject({ kind: "paragraph", align: "center", inlines: [{ kind: "image", image: { src: PNG, width: 680 } }] });
    expect(blocks[0].kind === "paragraph" && blocks[0].inlines[0].kind === "image" && blocks[0].inlines[0].image.height).toBeUndefined();
    expect(blocks[1]).toMatchObject({ kind: "paragraph", heading: 1, align: "center" });
    expect(minuteImages(blocks)).toHaveLength(1);
  });

  it("keeps headings, bold, alignment and lists as written", () => {
    const blocks = parseMinuteHtml(`<h2>ORDRE DU JOUR</h2><p style="text-align:justify">Le <strong>Président</strong> ouvre la séance.</p><ol><li><p>Budget</p></li><li><p>Divers</p></li></ol>`);
    expect(blocks.map((b) => b.kind === "paragraph" && [b.heading, b.align, b.marker])).toEqual([[2, "left", undefined], [undefined, "justify", undefined], [undefined, "left", "1."], [undefined, "left", "2."]]);
    expect(blocks[1]).toMatchObject({ inlines: [{ text: "Le ", style: {} }, { text: "Président", style: { bold: true } }, { text: " ouvre la séance." }] });
  });

  it("keeps a table with its merged cells and the picture inside a cell", () => {
    const [table] = parseMinuteHtml(`<table><tr><th colspan="2">Signatures</th></tr><tr><td rowspan="2">Le Président</td><td style="text-align:right"><img src="${PNG}" width="120" data-alignment="right"></td></tr><tr><td>Le Secrétaire</td></tr></table>`);
    expect(table.kind).toBe("table");
    if (table.kind !== "table") return;
    expect(table.rows.map((row) => row.map((cell) => [cell.colSpan, cell.rowSpan, cell.header]))).toEqual([[[2, 1, true]], [[1, 2, false], [1, 1, false]], [[1, 1, false]]]);
    expect(table.rows[1][1].blocks[0]).toMatchObject({ align: "right", inlines: [{ kind: "image" }] });
  });

  it("removes anything that is not part of the document", () => {
    const blocks = parseMinuteHtml(`<p>Texte</p><script>alert(1)</script><img src="x" onerror="alert(1)">`);
    expect(JSON.stringify(blocks)).not.toMatch(/alert|onerror|script/);
  });

  it("writes the text export as words, without tags or pictures", () => {
    const text = minuteToPlainText(parseMinuteHtml(`<p><img src="${PNG}"></p><h1>PV</h1><ul><li>Point A</li></ul><table><tr><td>Nom</td><td>Qualité</td></tr></table>`));
    expect(text).toContain("PV\n");
    expect(text).toContain("• Point A");
    expect(text).toContain("Nom | Qualité");
    expect(text).not.toMatch(/<|data:image/);
  });
});
