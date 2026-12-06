// Dependency-free handling of minutes templates: the imported document is kept
// as clean HTML (its real blocks, in order), never as a description of it.

const ALLOWED_TAGS = new Set([
  "p", "br", "strong", "em", "u", "h1", "h2", "h3", "h4", "ul", "ol", "li",
  "table", "thead", "tbody", "tr", "th", "td", "sup", "sub", "hr", "blockquote",
]);
const TAG_ALIASES: Record<string, string> = { b: "strong", i: "em", h5: "h4", h6: "h4" };
const ALIGNABLE = new Set(["p", "h1", "h2", "h3", "h4", "td", "th"]);

export const MAX_TEMPLATE_CHARS = 150000;
/** Largest single picture, and largest set of pictures, a template may carry (bytes of the image files). */
export const MAX_TEMPLATE_IMAGE_BYTES = 600_000;
export const MAX_TEMPLATE_IMAGES_BYTES = 1_500_000;
/** Widest a template picture is shown, in pixels (the text column of a page). */
export const MAX_TEMPLATE_IMAGE_WIDTH = 680;

// A picture is only ever kept as its own bytes (never a link), in a format every browser draws.
const SAFE_IMAGE_SRC = /^data:image\/(?:png|jpeg|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const IMAGE_TOKEN_SRC = /^image-modele-(\d{1,3})$/;
type ImageAlign = "left" | "center" | "right";

/** The only form a picture takes in a template or in minutes; anything else returns "". */
function safeImageTag(attrs: string, blockAlign: string | null): string {
  const src = /\bsrc\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? "";
  if (IMAGE_TOKEN_SRC.test(src)) return `<img src="${src}">`;
  if (!SAFE_IMAGE_SRC.test(src)) return "";
  const rest = attrs.replace(/\bsrc\s*=\s*"[^"]*"/i, "");
  const width = Math.min(Number(/\bwidth\s*=\s*["']?(\d{1,5})/i.exec(rest)?.[1] ?? 0), MAX_TEMPLATE_IMAGE_WIDTH);
  const own = /\bdata-alignment\s*=\s*["']?(left|center|right)\b/i.exec(rest)?.[1]?.toLowerCase();
  const align = own ?? (blockAlign === "center" || blockAlign === "right" ? blockAlign : "left");
  const alt = (/\balt\s*=\s*"([^"]*)"/i.exec(rest)?.[1] ?? "").replace(/[<>]/g, "").slice(0, 200);
  return `<img src="${src}" alt="${alt}"${width > 0 ? ` width="${width}"` : ""} data-alignment="${align}" style="max-width:100%;height:auto">`;
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** True when the stored template is the document itself (HTML blocks), not an older prose description. */
export function isTemplateHtml(content: unknown): content is string {
  return typeof content === "string" && /^\s*<(p|h[1-4]|table|ul|ol|hr|blockquote)\b/i.test(content);
}

/** Keeps only structural tags and embedded pictures; the only attributes kept are alignment, cell spans and picture size. */
export function cleanTemplateHtml(html: string): string {
  let blockAlign: string | null = null;
  const withoutBlocks = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|head|title|svg|iframe|object)\b[\s\S]*?<\/\1\s*>/gi, "");
  const cleaned = withoutBlocks.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (_m, slash: string, rawName: string, attrs: string) => {
    const lower = rawName.toLowerCase();
    const name = TAG_ALIASES[lower] ?? lower;
    if (name === "img") return slash ? "" : safeImageTag(attrs, blockAlign);
    if (!ALLOWED_TAGS.has(name)) return "";
    if (slash) {
      if (ALIGNABLE.has(name)) blockAlign = null;
      return `</${name}>`;
    }
    let kept = "";
    if (ALIGNABLE.has(name)) {
      const align = /align-(center|right|justify)\b/i.exec(attrs)?.[1] ?? /text-align\s*:\s*(center|right|justify)\b/i.exec(attrs)?.[1];
      if (align) kept += ` style="text-align:${align.toLowerCase()}"`;
      blockAlign = align ? align.toLowerCase() : null;
    }
    if (name === "td" || name === "th") {
      for (const span of ["colspan", "rowspan"]) {
        const value = new RegExp(`\\b${span}\\s*=\\s*["']?(\\d{1,3})`, "i").exec(attrs)?.[1];
        if (value && Number(value) > 1) kept += ` ${span}="${value}"`;
      }
    }
    return `<${name}${kept}>`;
  });
  return cleaned
    .replace(/<p[^>]*>(\s|&nbsp;|<br>)*<\/p>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface TemplateLine {
  text: string;
  /** Font size of the line; 0 when unknown (plain text). */
  size: number;
  /** True when the line starts a new block (blank line or wide gap before it). */
  breakBefore: boolean;
}

const BULLET = /^\s*(?:[-–—•▪■●◦*]|\u2022)\s+/;
const isUpperTitle = (text: string) => text.length <= 120 && /[A-ZÀ-Ý]{3}/.test(text) && text === text.toUpperCase() && !/[.;,]$/.test(text);

/** Rebuilds headings, paragraphs and bullet lists from the text lines of a PDF or text file. */
export function linesToTemplateHtml(lines: TemplateLine[]): string {
  const usable = lines.map((l) => ({ ...l, text: l.text.replace(/\s+/g, " ").trim() })).filter((l) => l.text);
  if (usable.length === 0) return "";
  const weights = new Map<number, number>();
  for (const l of usable) if (l.size > 0) weights.set(l.size, (weights.get(l.size) ?? 0) + l.text.length);
  const bodySize = [...weights.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
  const maxSize = Math.max(0, ...usable.map((l) => l.size));

  const out: string[] = [];
  let paragraph: string[] = [];
  let bullets: string[] = [];
  const flushParagraph = () => { if (paragraph.length) out.push(`<p>${escapeHtml(paragraph.join(" "))}</p>`); paragraph = []; };
  const flushBullets = () => { if (bullets.length) out.push(`<ul>${bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("")}</ul>`); bullets = []; };

  for (const line of usable) {
    const larger = bodySize > 0 && line.size > bodySize * 1.08;
    const heading = line.text.length <= 160 && (larger || isUpperTitle(line.text));
    if (heading) {
      flushParagraph(); flushBullets();
      const level = larger && line.size >= maxSize && maxSize > bodySize * 1.25 ? "h1" : "h2";
      out.push(`<${level}>${escapeHtml(line.text)}</${level}>`);
      continue;
    }
    if (BULLET.test(line.text)) {
      flushParagraph();
      bullets.push(line.text.replace(BULLET, ""));
      continue;
    }
    if (bullets.length && !line.breakBefore) {
      bullets[bullets.length - 1] += ` ${line.text}`;
      continue;
    }
    flushBullets();
    if (line.breakBefore) flushParagraph();
    paragraph.push(line.text);
  }
  flushParagraph(); flushBullets();
  return out.join("\n");
}

export function textToTemplateHtml(text: string): string {
  let blank = true;
  const lines: TemplateLine[] = [];
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    if (!raw.trim()) { blank = true; continue; }
    lines.push({ text: raw, size: 0, breakBefore: blank });
    blank = false;
  }
  return linesToTemplateHtml(lines);
}

const plainText = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();

/** Section titles of a template, in order: real headings, and short paragraphs written entirely in bold. */
export function templateOutline(html: string): string[] {
  const titles: string[] = [];
  const pattern = /<(h[1-4])\b[^>]*>([\s\S]*?)<\/\1>|<p\b[^>]*>\s*<strong>([\s\S]*?)<\/strong>\s*<\/p>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    const title = plainText(match[2] ?? match[3] ?? "");
    if (title && title.length <= 160) titles.push(title);
  }
  return titles;
}

const comparable = (text: string) =>
  text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const hasBlank = (title: string) => /\[[^\]]*\]|…|\.{3,}|_{3,}|\bx{3,}\b/i.test(title);

/** Template section titles that the generated minutes do not contain; titles with a blank to fill are not compared. */
export function missingTemplateSections(templateHtml: string, minutesHtml: string): string[] {
  const body = ` ${comparable(plainText(minutesHtml))} `;
  const seen = new Set<string>();
  const missing: string[] = [];
  for (const title of templateOutline(templateHtml)) {
    const key = comparable(title);
    if (!key || hasBlank(title) || seen.has(key)) continue;
    seen.add(key);
    if (!body.includes(` ${key} `)) missing.push(title);
  }
  return missing;
}


// ---------- Pictures of a template ----------

const IMAGE_TAG = /<img\b[^>]*>/gi;

/** Minutes or template text without its pictures, for anything that reads the words only (search, speech, analysis, text exports). */
export function withoutImages(html: string): string {
  return html.replace(IMAGE_TAG, "");
}

export function countTemplateImages(html: string): number {
  return html.match(IMAGE_TAG)?.length ?? 0;
}

/**
 * Takes the pictures out of a template: the text keeps one short marker per picture
 * (`<img src="image-modele-1">`), so the writer never sees or alters the picture itself.
 */
export function splitTemplateImages(html: string): { html: string; images: string[] } {
  const images: string[] = [];
  const marked = html.replace(IMAGE_TAG, (tag) => {
    const safe = safeImageTag(tag, null);
    if (!safe || IMAGE_TOKEN_SRC.test(/src="([^"]*)"/.exec(safe)?.[1] ?? "")) return "";
    images.push(safe);
    return `<img src="image-modele-${images.length}">`;
  });
  return { html: marked, images };
}

const hasWords = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").trim().length > 0;

/**
 * Puts the template's own pictures back in the written minutes, in place of their markers.
 * Any other picture is removed. A picture the writer left out is put back when its place is certain:
 * above the first words of the template, or below its last words; otherwise it is counted as missing.
 */
export function restoreTemplateImages(minutesHtml: string, markedTemplate: string, images: string[]): { html: string; missing: number } {
  const used = new Set<number>();
  let html = minutesHtml.replace(IMAGE_TAG, (tag) => {
    const index = Number(IMAGE_TOKEN_SRC.exec(/\bsrc\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? "")?.[1] ?? 0);
    if (index < 1 || index > images.length) return "";
    used.add(index);
    return images[index - 1];
  });
  const paragraph = (index: number) => {
    const align = /data-alignment="(center|right)"/.exec(images[index - 1])?.[1];
    return `<p${align ? ` style="text-align:${align}"` : ""}>${images[index - 1]}</p>`;
  };
  const above: string[] = [];
  const below: string[] = [];
  let missing = 0;
  for (let index = 1; index <= images.length; index++) {
    if (used.has(index)) continue;
    const at = markedTemplate.indexOf(`<img src="image-modele-${index}">`);
    if (at < 0) { missing++; continue; }
    if (!hasWords(markedTemplate.slice(0, at))) above.push(paragraph(index));
    else if (!hasWords(markedTemplate.slice(at))) below.push(paragraph(index));
    else missing++;
  }
  if (above.length) html = `${above.join("\n")}\n${html}`;
  if (below.length) html = `${html}\n${below.join("\n")}`;
  return { html, missing };
}

// ---------- Reading pictures out of a Word file (plain XML text, no library) ----------

export interface DocxDrawing {
  /** Relationship id of the picture file. */
  relId: string;
  /** Width the picture is shown at in the document, in pixels; 0 when unknown. */
  width: number;
  align: ImageAlign | null;
}

const EMU_PER_PIXEL = 9525;

/** Pictures of a Word XML part, in reading order, with the size and position Word shows them at. */
export function docxDrawings(xml: string): DocxDrawing[] {
  const found: { at: number; drawing: DocxDrawing }[] = [];
  const modern = /<wp:(inline|anchor)\b[\s\S]*?<\/wp:\1>/g;
  let match: RegExpExecArray | null;
  while ((match = modern.exec(xml)) !== null) {
    const relId = /\br:embed="([^"]+)"/.exec(match[0])?.[1];
    if (!relId) continue;
    const cx = Number(/<wp:extent\b[^>]*\bcx="(\d+)"/.exec(match[0])?.[1] ?? 0);
    const align = /<wp:positionH\b[^>]*>\s*<wp:align>(left|center|right)<\/wp:align>/.exec(match[0])?.[1] as ImageAlign | undefined;
    found.push({ at: match.index, drawing: { relId, width: Math.round(cx / EMU_PER_PIXEL), align: align ?? null } });
  }
  // Older documents draw pictures as VML shapes.
  const legacy = /<v:shape\b([^>]*)>(?:(?!<\/v:shape>)[\s\S])*?<v:imagedata\b[^>]*\br:id="([^"]+)"/g;
  while ((match = legacy.exec(xml)) !== null) {
    const size = /\bwidth:\s*([\d.]+)(pt|in|px)/.exec(match[1]);
    const factor = size?.[2] === "pt" ? 96 / 72 : size?.[2] === "in" ? 96 : 1;
    found.push({ at: match.index, drawing: { relId: match[2], width: size ? Math.round(Number(size[1]) * factor) : 0, align: null } });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.drawing);
}

/** Paragraphs of a Word XML part that hold pictures, with the paragraph's alignment. */
export function docxImageParagraphs(xml: string): { align: ImageAlign; drawings: DocxDrawing[] }[] {
  const paragraphs: { align: ImageAlign; drawings: DocxDrawing[] }[] = [];
  for (const paragraph of xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? []) {
    const drawings = docxDrawings(paragraph);
    if (drawings.length === 0) continue;
    const jc = /<w:jc\b[^>]*\bw:val="(center|right|end)"/.exec(paragraph)?.[1];
    const align: ImageAlign = jc === "center" ? "center" : jc ? "right" : drawings[0].align ?? "left";
    paragraphs.push({ align, drawings });
  }
  return paragraphs;
}

/** Relationship id → file path inside the Word archive, for one `.rels` part. */
export function docxRelationships(relsXml: string): Map<string, string> {
  const targets = new Map<string, string>();
  for (const tag of relsXml.match(/<Relationship\b[^>]*>/g) ?? []) {
    const id = /\bId="([^"]+)"/.exec(tag)?.[1];
    const target = /\bTarget="([^"]+)"/.exec(tag)?.[1];
    if (!id || !target || /\bTargetMode="External"/.test(tag)) continue;
    targets.set(id, target.startsWith("/") ? target.slice(1) : `word/${target.replace(/^\.\//, "")}`);
  }
  return targets;
}

/** Page header and footer parts of the first page, most likely first, as relationship ids. */
export function docxHeaderFooterIds(documentXml: string): { headers: string[]; footers: string[] } {
  const section = /<w:sectPr\b[\s\S]*?<\/w:sectPr>/.exec(documentXml)?.[0] ?? "";
  const order = /<w:titlePg\b/.test(section) ? ["first", "default", "even"] : ["default", "first", "even"];
  const pick = (kind: "header" | "footer") => {
    const byType = new Map<string, string>();
    for (const tag of section.match(new RegExp(`<w:${kind}Reference\\b[^>]*>`, "g")) ?? []) {
      const type = /\bw:type="([^"]+)"/.exec(tag)?.[1];
      const id = /\br:id="([^"]+)"/.exec(tag)?.[1];
      if (type && id) byType.set(type, id);
    }
    return order.map((type) => byType.get(type)).filter((id): id is string => !!id);
  };
  return { headers: pick("header"), footers: pick("footer") };
}
