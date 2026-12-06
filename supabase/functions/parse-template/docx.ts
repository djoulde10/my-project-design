import { Buffer } from "node:buffer";
import {
  docxDrawings, docxHeaderFooterIds, docxImageParagraphs, docxRelationships,
  MAX_TEMPLATE_IMAGE_BYTES, MAX_TEMPLATE_IMAGES_BYTES, MAX_TEMPLATE_IMAGE_WIDTH,
  type DocxDrawing,
} from "../_shared/templateStructure.ts";

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  "image/png": "image/png", "image/jpeg": "image/jpeg", "image/jpg": "image/jpeg", "image/gif": "image/gif",
};
const MAX_IMAGES = 20;

// Two reads of the same picture file give the same text, so a short print of it is enough to recognise it.
const fingerprint = (base64: string) => `${base64.length}:${base64.slice(0, 80)}:${base64.slice(-80)}`;

/** Width stored in the picture file itself (PNG and GIF), used when the document gives none. */
function ownWidth(base64: string, type: string): number {
  try {
    const head = Uint8Array.from(atob(base64.slice(0, 44)), (c) => c.charCodeAt(0));
    if (type === "image/png") return ((head[16] << 24) | (head[17] << 16) | (head[18] << 8) | head[19]) >>> 0;
    if (type === "image/gif") return head[6] | (head[7] << 8);
  } catch { /* unknown size: the picture is shown at its natural size */ }
  return 0;
}

export interface DocxTemplate {
  html: string;
  /** Pictures kept, and pictures left out (unsupported format or too heavy). */
  images: number;
  skippedImages: number;
}

/**
 * Word document as HTML: headings, bold, lists, tables, centred or right-aligned paragraphs,
 * and its pictures (body, page header and page footer) at the size and side Word shows them.
 */
export async function docxToHtml(bytes: Uint8Array): Promise<DocxTemplate> {
  const mammoth = (await import("npm:mammoth@1.8.0")).default;
  const JSZip = (await import("npm:jszip@3.10.1")).default;
  const zip = await JSZip.loadAsync(bytes);
  const text = async (path: string) => (await zip.file(path)?.async("string")) ?? "";
  const picture = async (path: string) => (await zip.file(path)?.async("base64")) ?? "";

  let usedBytes = 0;
  let images = 0;
  let skippedImages = 0;
  /** Attributes of the embedded picture, or null when it cannot be carried. */
  const embed = (base64: string, rawType: string, drawing?: DocxDrawing) => {
    const type = IMAGE_TYPES[rawType.toLowerCase()];
    const size = Math.floor(base64.length * 0.75);
    if (!type || !base64 || size > MAX_TEMPLATE_IMAGE_BYTES || usedBytes + size > MAX_TEMPLATE_IMAGES_BYTES || images >= MAX_IMAGES) {
      skippedImages++;
      return null;
    }
    usedBytes += size;
    images++;
    const width = Math.min(drawing?.width || ownWidth(base64, type), MAX_TEMPLATE_IMAGE_WIDTH);
    const attributes: Record<string, string> = { src: `data:${type};base64,${base64}` };
    if (width > 0) attributes.width = String(width);
    if (drawing?.align) attributes["data-alignment"] = drawing.align;
    return attributes;
  };

  const documentXml = await text("word/document.xml");
  const documentRels = docxRelationships(await text("word/_rels/document.xml.rels"));

  // Size and side of each body picture, recognised by its file when the converter hands it over.
  const hints = new Map<string, DocxDrawing[]>();
  for (const drawing of docxDrawings(documentXml)) {
    const path = documentRels.get(drawing.relId);
    const base64 = path ? await picture(path) : "";
    if (!base64) continue;
    const key = fingerprint(base64);
    hints.set(key, [...(hints.get(key) ?? []), drawing]);
  }

  // Pictures of the page header or footer (logo, letterhead), which the converter does not read.
  const partPictures = async (relIds: string[]) => {
    for (const relId of relIds) {
      const path = documentRels.get(relId);
      if (!path) continue;
      const xml = await text(path);
      const paragraphs = docxImageParagraphs(xml);
      if (paragraphs.length === 0) continue;
      const rels = docxRelationships(await text(path.replace(/^word\//, "word/_rels/") + ".rels"));
      const blocks: string[] = [];
      for (const paragraph of paragraphs) {
        const tags: string[] = [];
        for (const drawing of paragraph.drawings) {
          const file = rels.get(drawing.relId);
          const attributes = file ? embed(await picture(file), file.split(".").pop() ?? "", drawing) : null;
          if (!attributes) continue;
          tags.push(`<img src="${attributes.src}"${attributes.width ? ` width="${attributes.width}"` : ""} data-alignment="${paragraph.align}">`);
        }
        if (tags.length) blocks.push(`<p class="align-${paragraph.align}">${tags.join(" ")}</p>`);
      }
      if (blocks.length) return blocks.join("\n");
    }
    return "";
  };
  const parts = docxHeaderFooterIds(documentXml);
  const header = await partPictures(parts.headers);

  // deno-lint-ignore no-explicit-any
  const keepAlignment = mammoth.transforms.paragraph((p: any) =>
    (p.alignment === "center" || p.alignment === "right") && !p.styleName ? { ...p, styleName: `align-${p.alignment}` } : p);
  const result = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) }, {
    transformDocument: keepAlignment,
    styleMap: [
      "p[style-name='align-center'] => p.align-center:fresh",
      "p[style-name='align-right'] => p.align-right:fresh",
    ],
    // deno-lint-ignore no-explicit-any
    convertImage: mammoth.images.imgElement(async (image: any) => {
      const base64: string = await image.read("base64");
      return embed(base64, image.contentType ?? "", hints.get(fingerprint(base64))?.shift()) ?? { src: "" };
    }),
  });
  const footer = await partPictures(parts.footers);

  return { html: [header, result.value, footer].filter(Boolean).join("\n"), images, skippedImages };
}
