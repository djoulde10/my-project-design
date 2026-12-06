import { describe, expect, it } from "vitest";
import {
  cleanTemplateHtml, isTemplateHtml, linesToTemplateHtml, missingTemplateSections, templateOutline, textToTemplateHtml,
} from "../../supabase/functions/_shared/templateStructure";

const template = [
  '<p style="text-align:center"><strong>PROCÈS-VERBAL DU CONSEIL D\'ADMINISTRATION</strong></p>',
  "<p>L'an [année], le Conseil s'est réuni à [lieu].</p>",
  "<h1>I. Étaient présents</h1><table><tr><td><p>Nom</p></td><td><p>Qualité</p></td></tr></table>",
  "<h1>II. Ordre du jour</h1><h1>III. Délibérations</h1>",
  "<p><strong>RÉSOLUTION N° [numéro]</strong></p>",
].join("");

describe("minutes template kept as the document itself", () => {
  it("keeps the blocks, alignment and cell spans, and drops everything else", () => {
    const html = cleanTemplateHtml(
      '<p class="align-center" onclick="x()"><b>TITRE</b></p><script>alert(1)</script><img src="x"><p></p>' +
      '<table><tr><td colspan="2" style="color:red">A</td></tr></table><a href="https://x.test">lien</a><h6>Note</h6>',
    );
    expect(html).toBe('<p style="text-align:center"><strong>TITRE</strong></p><table><tr><td colspan="2">A</td></tr></table>lien<h4>Note</h4>');
  });

  it("tells a stored document from an older prose description", () => {
    expect(isTemplateHtml(template)).toBe(true);
    expect(isTemplateHtml("Ce modèle comporte trois sections : ...")).toBe(false);
    expect(isTemplateHtml(null)).toBe(false);
  });

  it("lists the section titles in the order of the template", () => {
    expect(templateOutline(template)).toEqual([
      "PROCÈS-VERBAL DU CONSEIL D'ADMINISTRATION", "I. Étaient présents", "II. Ordre du jour", "III. Délibérations", "RÉSOLUTION N° [numéro]",
    ]);
  });

  it("rebuilds titles, paragraphs and lists from PDF lines", () => {
    const html = linesToTemplateHtml([
      { text: "PROCÈS-VERBAL DU COMITÉ D'AUDIT", size: 14, breakBefore: true },
      { text: "L'an deux mille vingt-quatre, le comité s'est réuni au siège de la", size: 11, breakBefore: true },
      { text: "société sous la présidence de M. X.", size: 11, breakBefore: false },
      { text: "1. Ouverture de la séance", size: 12, breakBefore: true },
      { text: "- Première résolution : adoptée.", size: 11, breakBefore: true },
      { text: "- Deuxième résolution <rejetée>.", size: 11, breakBefore: false },
    ]);
    expect(html).toBe([
      "<h1>PROCÈS-VERBAL DU COMITÉ D'AUDIT</h1>",
      "<p>L'an deux mille vingt-quatre, le comité s'est réuni au siège de la société sous la présidence de M. X.</p>",
      "<h2>1. Ouverture de la séance</h2>",
      "<ul><li>Première résolution : adoptée.</li><li>Deuxième résolution &lt;rejetée&gt;.</li></ul>",
    ].join("\n"));
  });

  it("splits a text file on blank lines", () => {
    expect(textToTemplateHtml("ORDRE DU JOUR\nPremier point\nsuite du point\n\nSecond paragraphe"))
      .toBe("<h2>ORDRE DU JOUR</h2>\n<p>Premier point suite du point</p>\n<p>Second paragraphe</p>");
  });
});

describe("minutes checked against the selected template", () => {
  it("reports nothing when every section title of the template is in the minutes", () => {
    const minutes = "<p><strong>Procès-verbal du Conseil d'administration</strong></p><h1>I. Étaient présents</h1><h1>II. Ordre du jour</h1><h1>III. Délibérations</h1><p><strong>RÉSOLUTION N° 1</strong></p>";
    expect(missingTemplateSections(template, minutes)).toEqual([]);
  });

  it("names each section title of the template that the minutes leave out", () => {
    const minutes = "<h1>I. Étaient présents</h1><h2>Délibérations</h2>";
    expect(missingTemplateSections(template, minutes)).toEqual([
      "PROCÈS-VERBAL DU CONSEIL D'ADMINISTRATION", "II. Ordre du jour", "III. Délibérations",
    ]);
  });
});
