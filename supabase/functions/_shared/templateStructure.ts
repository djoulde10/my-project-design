// Dependency-free handling of minutes templates: the imported document is kept
// as clean HTML (its real blocks, in order), never as a description of it.

const ALLOWED_TAGS = new Set([
  "p", "br", "strong", "em", "u", "h1", "h2", "h3", "h4", "ul", "ol", "li",
  "table", "thead", "tbody", "tr", "th", "td", "sup", "sub", "hr", "blockquote",
]);
const TAG_ALIASES: Record<string, string> = { b: "strong", i: "em", h5: "h4", h6: "h4" };
const ALIGNABLE = new Set(["p", "h1", "h2", "h3", "h4", "td", "th"]);

export const MAX_TEMPLATE_CHARS = 150000;

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** True when the stored template is the document itself (HTML blocks), not an older prose description. */
export function isTemplateHtml(content: unknown): content is string {
  return typeof content === "string" && /^\s*<(p|h[1-4]|table|ul|ol|hr|blockquote)\b/i.test(content);
}

/** Keeps only structural tags; the only attributes kept are alignment and cell spans. */
export function cleanTemplateHtml(html: string): string {
  const withoutBlocks = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|head|title|svg|iframe|object)\b[\s\S]*?<\/\1\s*>/gi, "");
  const cleaned = withoutBlocks.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g, (_m, slash: string, rawName: string, attrs: string) => {
    const lower = rawName.toLowerCase();
    const name = TAG_ALIASES[lower] ?? lower;
    if (!ALLOWED_TAGS.has(name)) return "";
    if (slash) return `</${name}>`;
    let kept = "";
    if (ALIGNABLE.has(name)) {
      const align = /align-(center|right|justify)\b/i.exec(attrs)?.[1] ?? /text-align\s*:\s*(center|right|justify)\b/i.exec(attrs)?.[1];
      if (align) kept += ` style="text-align:${align.toLowerCase()}"`;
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
