import { describe, expect, it } from "vitest";
import {
  cleanTemplateHtml, countTemplateImages, docxDrawings, docxHeaderFooterIds, docxImageParagraphs, docxRelationships,
  isTemplateHtml, linesToTemplateHtml, missingTemplateSections, restoreTemplateImages, splitTemplateImages,
  templateOutline, textToTemplateHtml, withoutImages,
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

describe("pictures of the selected template", () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const logo = `<img src="${png}" alt="" width="120" data-alignment="center" style="max-width:100%;height:auto">`;
  const stamp = `<img src="${png}" alt="" width="90" data-alignment="right" style="max-width:100%;height:auto">`;
  const withPictures = `<p style="text-align:center">${logo}</p><h1>I. Ordre du jour</h1><p>Texte</p><p style="text-align:right">${stamp}</p>`;

  it("keeps an embedded picture with its size and the side of its paragraph, and nothing else from the tag", () => {
    const html = cleanTemplateHtml(`<p class="align-center"><img src="${png}" width="120" onerror="x()" class="k"></p>`);
    expect(html).toBe(`<p style="text-align:center">${logo}</p>`);
  });

  it("refuses a picture that is a link or a format that can carry code", () => {
    expect(cleanTemplateHtml('<p>A<img src="https://x.test/logo.png"></p>')).toBe("<p>A</p>");
    expect(cleanTemplateHtml('<p>A<img src="data:image/svg+xml;base64,PHN2Zz4="></p>')).toBe("<p>A</p>");
    expect(cleanTemplateHtml('<p>A<img src="javascript:alert(1)"></p>')).toBe("<p>A</p>");
  });

  it("shows the writer one marker per picture instead of the picture", () => {
    const { html, images } = splitTemplateImages(withPictures);
    expect(html).toBe('<p style="text-align:center"><img src="image-modele-1"></p><h1>I. Ordre du jour</h1><p>Texte</p><p style="text-align:right"><img src="image-modele-2"></p>');
    expect(images).toEqual([logo, stamp]);
  });

  it("puts each picture of the template back at its marker, unchanged", () => {
    const { html: marked, images } = splitTemplateImages(withPictures);
    const written = '<p style="text-align:center"><img src="image-modele-1"></p><h1>I. Ordre du jour</h1><p>Budget adopté.</p><p style="text-align:right"><img src="image-modele-2" /></p>';
    const restored = restoreTemplateImages(written, marked, images);
    expect(restored.missing).toBe(0);
    expect(restored.html).toBe(`<p style="text-align:center">${logo}</p><h1>I. Ordre du jour</h1><p>Budget adopté.</p><p style="text-align:right">${stamp}</p>`);
  });

  it("removes any picture the template does not contain", () => {
    const { html: marked, images } = splitTemplateImages(withPictures);
    const written = '<p><img src="image-modele-1"></p><p><img src="https://evil.test/x.png"><img src="image-modele-9">Texte</p><p><img src="image-modele-2"></p>';
    expect(restoreTemplateImages(written, marked, images).html).toBe(`<p>${logo}</p><p>Texte</p><p>${stamp}</p>`);
  });

  it("puts back a forgotten picture above the first words or below the last ones, and counts any other as missing", () => {
    const { html: marked, images } = splitTemplateImages(withPictures);
    const restored = restoreTemplateImages("<h1>I. Ordre du jour</h1><p>Budget adopté.</p>", marked, images);
    expect(restored.missing).toBe(0);
    expect(restored.html).toBe(`<p style="text-align:center">${logo}</p>\n<h1>I. Ordre du jour</h1><p>Budget adopté.</p>\n<p style="text-align:right">${stamp}</p>`);

    const middle = splitTemplateImages(`<p>Avant</p><p>${logo}</p><p>Après</p>`);
    expect(restoreTemplateImages("<p>Avant</p><p>Après</p>", middle.html, middle.images).missing).toBe(1);
  });

  it("reads the words of minutes without their pictures", () => {
    expect(withoutImages(withPictures)).toBe('<p style="text-align:center"></p><h1>I. Ordre du jour</h1><p>Texte</p><p style="text-align:right"></p>');
    expect(countTemplateImages(withPictures)).toBe(2);
  });
});

describe("pictures read from a Word file", () => {
  it("finds each picture with the width and side Word shows it at", () => {
    const xml = '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="1905000" cy="952500"/><a:blip r:embed="rId5"/></wp:inline></w:drawing></w:r></w:p>' +
      '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:anchor><wp:positionH relativeFrom="margin"><wp:align>right</wp:align></wp:positionH><wp:extent cx="952500" cy="952500"/><a:blip r:embed="rId6"/></wp:anchor></w:drawing></w:r></w:p>';
    expect(docxDrawings(xml)).toEqual([
      { relId: "rId5", width: 200, align: null },
      { relId: "rId6", width: 100, align: "right" },
    ]);
    expect(docxImageParagraphs(xml).map((p) => p.align)).toEqual(["left", "center"]);
  });

  it("resolves picture files and the header of the first page", () => {
    const rels = docxRelationships('<Relationship Id="rId5" Type="x/image" Target="media/image1.png"/><Relationship Id="rId9" Type="x/hyperlink" Target="https://x.test" TargetMode="External"/>');
    expect([...rels.entries()]).toEqual([["rId5", "word/media/image1.png"]]);
    const doc = '<w:body><w:sectPr><w:headerReference w:type="default" r:id="rId7"/><w:headerReference w:type="first" r:id="rId8"/><w:footerReference w:type="default" r:id="rId10"/><w:titlePg/></w:sectPr></w:body>';
    expect(docxHeaderFooterIds(doc)).toEqual({ headers: ["rId8", "rId7"], footers: ["rId10"] });
  });
});
