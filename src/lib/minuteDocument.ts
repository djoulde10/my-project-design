// The minutes as a list of blocks (headings, paragraphs, tables, pictures), read from the stored HTML.
// Every file export is drawn from this one reading, so PDF and Word show the same document as the screen.
import DOMPurify from "dompurify";

export type Align = "left" | "center" | "right" | "justify";

export interface TextStyle {
  bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean;
  sup?: boolean; sub?: boolean;
  /** Six hex digits, no "#". */
  color?: string;
  /** Points. */
  size?: number;
  link?: string;
}

/** Sizes are CSS pixels, as written in the document. */
export interface ImageSpec { src: string; alt: string; width?: number; height?: number; maxWidth?: number; align?: Align }

export type Inline =
  | { kind: "text"; text: string; style: TextStyle }
  | { kind: "break" }
  | { kind: "image"; image: ImageSpec };

export interface ParagraphBlock {
  kind: "paragraph"; inlines: Inline[]; align: Align;
  heading?: 1 | 2 | 3 | 4; indent: number; marker?: string; quote?: boolean;
}
export interface TableCell { blocks: Block[]; colSpan: number; rowSpan: number; header: boolean; fill?: string }
/** `borderless` is a side-by-side row (a logo next to a name), not a drawn table. */
export interface TableBlock { kind: "table"; rows: TableCell[][]; borderless: boolean }
export interface RuleBlock { kind: "rule"; color?: string }
export type Block = ParagraphBlock | TableBlock | RuleBlock;

const POLICY = {
  ALLOWED_TAGS: ["p", "br", "strong", "b", "em", "i", "u", "h1", "h2", "h3", "h4", "ul", "ol", "li", "blockquote", "a", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "img", "figure", "span", "div", "sub", "sup", "s", "hr"],
  ALLOWED_ATTR: ["href", "style", "src", "alt", "width", "height", "colspan", "rowspan", "data-alignment", "start"],
};
const BLOCK_TAGS = new Set(["p", "h1", "h2", "h3", "h4", "div", "figure", "blockquote", "ul", "ol", "li", "table", "hr"]);

interface Ctx { align: Align; indent: number; style: TextStyle; quote: boolean }

const css = (el: Element) => el.getAttribute("style") ?? "";
const cssValue = (style: string, property: string) =>
  new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "i").exec(style)?.[1]?.trim();
const px = (value: string | null | undefined) => {
  const match = /^(\d+(?:\.\d+)?)(px)?$/i.exec((value ?? "").trim());
  return match && Number(match[1]) > 0 ? Number(match[1]) : undefined;
};

export function hexColor(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const hex = /#([0-9a-f]{6})\b/i.exec(value)?.[1] ?? /#([0-9a-f]{3})\b/i.exec(value)?.[1];
  if (hex) return (hex.length === 3 ? hex.replace(/./g, "$&$&") : hex).toLowerCase();
  const rgb = /rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/i.exec(value);
  if (!rgb) return undefined;
  return rgb.slice(1, 4).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("");
}

function alignOf(el: Element): Align | undefined {
  const value = cssValue(css(el), "text-align")?.toLowerCase();
  return value === "center" || value === "right" || value === "justify" || value === "left" ? value : undefined;
}

function styleOf(el: Element, base: TextStyle): TextStyle {
  const style = css(el);
  if (!style) return base;
  const next = { ...base };
  const color = hexColor(cssValue(style, "color"));
  if (color) next.color = color;
  const size = /^(\d+(?:\.\d+)?)(px|pt)$/i.exec(cssValue(style, "font-size") ?? "");
  if (size) next.size = Number(size[1]) * (size[2].toLowerCase() === "px" ? 0.75 : 1);
  const weight = cssValue(style, "font-weight");
  if (weight) next.bold = /bold/i.test(weight) || Number(weight) >= 600;
  if (/italic/i.test(cssValue(style, "font-style") ?? "")) next.italic = true;
  const decoration = cssValue(style, "text-decoration") ?? "";
  if (/underline/i.test(decoration)) next.underline = true;
  if (/line-through/i.test(decoration)) next.strike = true;
  return next;
}

function inlinesOf(node: Node, style: TextStyle): Inline[] {
  if (node.nodeType === 3) {
    const text = (node.textContent ?? "").replace(/[ \t\r\n\f]+/g, " ");
    return text ? [{ kind: "text", text, style }] : [];
  }
  if (node.nodeType !== 1) return [];
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === "br") return [{ kind: "break" }];
  if (tag === "img") {
    const src = el.getAttribute("src") ?? "";
    if (!src) return [];
    const own = el.getAttribute("data-alignment");
    return [{
      kind: "image",
      image: {
        src, alt: el.getAttribute("alt") ?? "",
        width: px(el.getAttribute("width")) ?? px(cssValue(css(el), "width")),
        height: px(el.getAttribute("height")) ?? px(cssValue(css(el), "height")),
        maxWidth: px(cssValue(css(el), "max-width")),
        align: own === "left" || own === "center" || own === "right" ? own : undefined,
      },
    }];
  }
  let next = styleOf(el, style);
  if (tag === "strong" || tag === "b") next = { ...next, bold: true };
  else if (tag === "em" || tag === "i") next = { ...next, italic: true };
  else if (tag === "u") next = { ...next, underline: true };
  else if (tag === "s") next = { ...next, strike: true };
  else if (tag === "sup") next = { ...next, sup: true, sub: false };
  else if (tag === "sub") next = { ...next, sub: true, sup: false };
  else if (tag === "a") {
    const href = el.getAttribute("href") ?? "";
    if (/^(https?:|mailto:)/i.test(href)) next = { ...next, link: href, underline: true, color: next.color ?? "1155cc" };
  }
  return Array.from(el.childNodes).flatMap((child) => inlinesOf(child, next));
}

/** Collapses the spaces HTML ignores: at the start and end of a line, and doubled between two pieces. */
function tidy(inlines: Inline[]): Inline[] {
  const out: Inline[] = [];
  let afterSpace = true;
  const trimEnd = () => {
    const last = out[out.length - 1];
    if (last?.kind !== "text") return;
    const text = last.text.replace(/ +$/, "");
    if (text) out[out.length - 1] = { ...last, text };
    else { out.pop(); trimEnd(); }
  };
  for (const inline of inlines) {
    if (inline.kind === "text") {
      const text = afterSpace ? inline.text.replace(/^ +/, "") : inline.text;
      if (!text) continue;
      out.push({ ...inline, text });
      afterSpace = text.endsWith(" ");
    } else {
      if (inline.kind === "break") { trimEnd(); afterSpace = true; } else afterSpace = false;
      out.push(inline);
    }
  }
  trimEnd();
  return out;
}

function paragraph(inlines: Inline[], ctx: Ctx, keepEmpty: boolean, heading?: 1 | 2 | 3 | 4): ParagraphBlock | null {
  const tidied = tidy(inlines);
  if (tidied.length === 0 && !keepEmpty) return null;
  const pictures = tidied.filter((i) => i.kind === "image");
  const onlyPictures = pictures.length > 0 && tidied.every((i) => i.kind !== "text");
  const pictureAlign = onlyPictures && pictures[0].kind === "image" ? pictures[0].image.align : undefined;
  return {
    kind: "paragraph", inlines: tidied, align: pictureAlign ?? ctx.align, indent: ctx.indent,
    ...(heading ? { heading } : {}), ...(ctx.quote ? { quote: true } : {}),
  };
}

function borderRule(el: Element): RuleBlock[] {
  const border = cssValue(css(el), "border-bottom");
  return border && !/\bnone\b|^0/i.test(border) ? [{ kind: "rule", color: hexColor(border) }] : [];
}

function tableOf(table: Element, ctx: Ctx): TableBlock {
  const rows = Array.from(table.querySelectorAll("tr")).filter((tr) => tr.closest("table") === table);
  return {
    kind: "table", borderless: false,
    rows: rows.map((tr) => Array.from(tr.children)
      .filter((cell) => /^t[dh]$/i.test(cell.tagName))
      .map((cell): TableCell => {
        const header = cell.tagName.toLowerCase() === "th";
        const style = css(cell);
        return {
          blocks: blocksOf(Array.from(cell.childNodes), {
            align: alignOf(cell) ?? "left", indent: 0, quote: false,
            style: styleOf(cell, header ? { ...ctx.style, bold: true } : ctx.style),
          }),
          colSpan: Math.max(1, Number(cell.getAttribute("colspan")) || 1),
          rowSpan: Math.max(1, Number(cell.getAttribute("rowspan")) || 1),
          header,
          fill: hexColor(cssValue(style, "background-color") ?? cssValue(style, "background")) ?? (header ? "f2f2f2" : undefined),
        };
      }))
      .filter((row) => row.length > 0),
  };
}

function blockOf(el: Element, tag: string, ctx: Ctx): Block[] {
  if (tag === "hr") return [{ kind: "rule" }];
  if (tag === "table") return [tableOf(el, ctx)];
  if (tag === "p" || /^h[1-4]$/.test(tag)) {
    const heading = tag === "p" ? undefined : (Number(tag[1]) as 1 | 2 | 3 | 4);
    const inlines = Array.from(el.childNodes).flatMap((child) => inlinesOf(child, styleOf(el, ctx.style)));
    const block = paragraph(inlines, { ...ctx, align: alignOf(el) ?? ctx.align }, true, heading);
    return block ? [block] : [];
  }
  if (tag === "ul" || tag === "ol") {
    let number = Number(el.getAttribute("start")) || 1;
    const out: Block[] = [];
    for (const li of Array.from(el.children).filter((child) => child.tagName.toLowerCase() === "li")) {
      const inner = { ...ctx, indent: ctx.indent + 1, align: alignOf(li) ?? ctx.align };
      const blocks = blocksOf(Array.from(li.childNodes), inner);
      const marker = tag === "ul" ? "•" : `${number++}.`;
      if (blocks[0]?.kind === "paragraph") blocks[0] = { ...blocks[0], marker };
      else blocks.unshift({ kind: "paragraph", inlines: [], align: inner.align, indent: inner.indent, marker });
      out.push(...blocks);
    }
    return out;
  }
  if (tag === "blockquote") return blocksOf(Array.from(el.childNodes), { ...ctx, indent: ctx.indent + 1, quote: true });
  // div, figure, stray li
  const inner: Ctx = { ...ctx, align: alignOf(el) ?? ctx.align, style: styleOf(el, ctx.style) };
  const sideBySide = /(?:^|;)\s*display\s*:\s*(?:inline-)?flex/i.test(css(el)) && el.children.length > 1;
  if (!sideBySide) return [...blocksOf(Array.from(el.childNodes), inner), ...borderRule(el)];
  const cells = Array.from(el.children).map((child): TableCell => ({
    blocks: blocksOf([child], inner), colSpan: 1, rowSpan: 1, header: false,
  }));
  return [{ kind: "table", borderless: true, rows: [cells] }, ...borderRule(el)];
}

function blocksOf(nodes: Node[], ctx: Ctx): Block[] {
  const out: Block[] = [];
  let loose: Inline[] = [];
  const flush = () => {
    const block = paragraph(loose, ctx, false);
    if (block) out.push(block);
    loose = [];
  };
  for (const node of nodes) {
    const tag = node.nodeType === 1 ? (node as Element).tagName.toLowerCase() : "";
    if (!BLOCK_TAGS.has(tag)) { loose.push(...inlinesOf(node, ctx.style)); continue; }
    flush();
    out.push(...blockOf(node as Element, tag, ctx));
  }
  flush();
  return out;
}

export const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** True when the minutes are stored as a formatted document rather than as plain typed text. */
export function isFormattedMinute(content: string): boolean {
  return /<(p|h[1-4]|div|table|ul|ol|img|br|figure|blockquote|hr|strong|em|span)\b[^>]*>/i.test(content);
}

export function parseMinuteHtml(content: string): Block[] {
  const html = isFormattedMinute(content)
    ? content
    : content.replace(/\r/g, "").split("\n").map((line) => `<p>${escapeHtml(line)}</p>`).join("");
  const clean = DOMPurify.sanitize(html, POLICY) as string;
  const body = new DOMParser().parseFromString(`<body>${clean}</body>`, "text/html").body;
  return blocksOf(Array.from(body.childNodes), { align: "left", indent: 0, style: {}, quote: false });
}

export function minuteImages(blocks: Block[]): ImageSpec[] {
  return blocks.flatMap((block) => {
    if (block.kind === "paragraph") return block.inlines.flatMap((i) => (i.kind === "image" ? [i.image] : []));
    if (block.kind === "table") return block.rows.flatMap((row) => row.flatMap((cell) => minuteImages(cell.blocks)));
    return [];
  });
}

/** The words of the minutes, one block per line, for the text export. */
export function minuteToPlainText(blocks: Block[]): string {
  const lines = (list: Block[]): string[] => list.flatMap((block) => {
    if (block.kind === "rule") return ["----------------------------------------"];
    if (block.kind === "table") {
      return block.rows.map((row) => row.map((cell) => lines(cell.blocks).join(" ").trim()).join(block.borderless ? "  " : " | "));
    }
    const text = block.inlines.map((i) => (i.kind === "text" ? i.text : i.kind === "break" ? "\n" : "")).join("");
    const line = `${"  ".repeat(Math.max(0, block.indent - (block.marker ? 1 : 0)))}${block.marker ? `${block.marker} ` : ""}${text}`;
    return block.heading ? ["", line, ""] : [line];
  });
  return lines(blocks).join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}
