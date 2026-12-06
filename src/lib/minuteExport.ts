// PDF and Word files of the minutes, drawn block by block from the document itself
// (see minuteDocument.ts): same headings, tables, alignments and pictures as on screen.
import type { jsPDF } from "jspdf";
import {
  minuteImages, parseMinuteHtml,
  type Align, type Block, type ImageSpec, type ParagraphBlock, type TableBlock, type TableCell, type TextStyle,
} from "./minuteDocument";

// ---------- Page (points) ----------
const PAGE = { width: 595.28, height: 841.89, margin: 56.7 };
const CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin;
const CONTENT_HEIGHT = PAGE.height - 2 * PAGE.margin;
const PX = 0.75; // one CSS pixel in points
const BODY_SIZE = 11;
const HEADING_SIZE = { 1: 20, 2: 15, 3: 13, 4: 11.5 } as const;
const HEADING_BEFORE = { 1: 14, 2: 12, 3: 10, 4: 8 } as const;
const INDENT = 18;
const CELL_PAD_X = 5;
const CELL_PAD_Y = 3.5;

// ---------- Pictures ----------
export interface LoadedImage { id: string; dataUrl: string; bytes: Uint8Array; format: "png" | "jpeg"; width: number; height: number }
type Images = Map<string, LoadedImage>;

function bytesOf(dataUrl: string): Uint8Array {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function loadImage(src: string, id: string): Promise<LoadedImage | null> {
  let objectUrl: string | null = null;
  try {
    const direct = /^data:image\/(png|jpeg);base64,/i.exec(src)?.[1].toLowerCase() as "png" | "jpeg" | undefined;
    let url = src;
    if (!/^data:image\//i.test(src)) {
      const absolute = new URL(src, window.location.href);
      if (!/^https?:$/.test(absolute.protocol)) return null;
      const response = await fetch(absolute.href);
      if (!response.ok) return null;
      objectUrl = URL.createObjectURL(await response.blob());
      url = objectUrl;
    }
    const element = new Image();
    element.src = url;
    await element.decode();
    const width = element.naturalWidth;
    const height = element.naturalHeight;
    if (!width || !height) return null;
    if (direct) return { id, dataUrl: src, bytes: bytesOf(src), format: direct, width, height };
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(element, 0, 0);
    const dataUrl = canvas.toDataURL("image/png");
    return { id, dataUrl, bytes: bytesOf(dataUrl), format: "png", width, height };
  } catch {
    return null;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

async function loadImages(blocks: Block[]): Promise<{ images: Images; missing: number }> {
  const sources = [...new Set(minuteImages(blocks).map((image) => image.src))];
  const loaded = await Promise.all(sources.map((src, index) => loadImage(src, `image-${index + 1}`)));
  const images: Images = new Map();
  loaded.forEach((image, index) => { if (image) images.set(sources[index], image); });
  return { images, missing: sources.length - images.size };
}

/** Size of a picture on the page, in points: the size the document gives it, never wider than its place. */
export function imageSize(spec: ImageSpec, natural: { width: number; height: number }, maxWidth: number, maxHeight = CONTENT_HEIGHT) {
  const ratio = natural.width / natural.height;
  let width = spec.width;
  let height = spec.height;
  if (width && !height) height = width / ratio;
  else if (height && !width) width = height * ratio;
  else if (!width || !height) { width = natural.width; height = natural.height; }
  let w = width * PX;
  let h = height * PX;
  const limit = Math.min(maxWidth, (spec.maxWidth ?? Infinity) * PX);
  if (w > limit) { h *= limit / w; w = limit; }
  if (h > maxHeight) { w *= maxHeight / h; h = maxHeight; }
  return { width: w, height: h };
}

// ---------- Text measuring (shared by both files, so tables get the same columns) ----------
const WIN_ANSI_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const REPLACEMENTS: Record<string, string> = {
  "\u202f": "\u00a0", "\u2009": " ", "\u2007": "\u00a0", "\u2002": " ", "\u2003": " ", "\u200a": " ", "\u200b": "",
  "\u2011": "-", "\u2010": "-", "\u2212": "-", "\u2192": "->", "\u2190": "<-", "\u2265": ">=", "\u2264": "<=",
  "\u2260": "!=", "\u2610": "[ ]", "\u2611": "[x]", "\u2612": "[x]", "\u2713": "x", "\u2714": "x", "\u25cf": "•",
  "\u25aa": "•", "\u25a0": "•", "\u25e6": "o", "\u2026": "…",
};
/** The built-in PDF typeface only draws Western European characters; anything else gets its nearest plain form. */
export function pdfText(text: string): string {
  return Array.from(text).map((char) => {
    if (char in REPLACEMENTS) return REPLACEMENTS[char];
    return char.charCodeAt(0) <= 0xff || WIN_ANSI_EXTRA.includes(char) ? char : "?";
  }).join("");
}

const fontStyle = (style: TextStyle) => (style.bold ? (style.italic ? "bolditalic" : "bold") : style.italic ? "italic" : "normal");
const baseSize = (block: ParagraphBlock) => (block.heading ? HEADING_SIZE[block.heading] : BODY_SIZE);

interface Atom {
  kind: "word" | "space" | "image" | "break";
  w: number; h: number;
  text?: string; style?: TextStyle; size?: number; rise?: number; image?: LoadedImage;
}

// Widths of the characters the built-in typeface draws but jsPDF has no width for: [regular, bold], in thousandths.
const EXTRA_WIDTHS: Record<string, [number, number]> = {
  "€": [556, 556], "‚": [222, 278], "ƒ": [556, 556], "„": [333, 500], "…": [1000, 1000], "†": [556, 556], "‡": [556, 556],
  "ˆ": [333, 333], "‰": [1000, 1000], "Š": [667, 667], "‹": [333, 333], "Œ": [1000, 1000], "Ž": [611, 611],
  "‘": [222, 278], "’": [222, 278], "“": [333, 500], "”": [333, 500], "•": [350, 350], "–": [556, 556], "—": [1000, 1000],
  "˜": [333, 333], "™": [1000, 1000], "š": [500, 556], "›": [333, 333], "œ": [944, 944], "ž": [500, 500], "Ÿ": [667, 667],
};
const unitWidths = new Map<string, number>();

/** Width of a piece of text as the PDF reader draws it: letter by letter, without kerning. */
function measure(doc: jsPDF, text: string, style: TextStyle, size: number): number {
  const font = fontStyle(style);
  doc.setFont("helvetica", font);
  let units = 0;
  for (const raw of text) {
    const char = raw === "\u00a0" ? " " : raw;
    const key = `${style.bold ? "b" : "n"}${char}`;
    let width = unitWidths.get(key);
    if (width === undefined) {
      width = EXTRA_WIDTHS[char] ? EXTRA_WIDTHS[char][style.bold ? 1 : 0] / 1000 : doc.getStringUnitWidth(char);
      unitWidths.set(key, width);
    }
    units += width;
  }
  return units * size;
}

function atomsOf(doc: jsPDF, block: ParagraphBlock, images: Images, maxWidth: number): Atom[] {
  const atoms: Atom[] = [];
  for (const inline of block.inlines) {
    if (inline.kind === "break") { atoms.push({ kind: "break", w: 0, h: 0 }); continue; }
    if (inline.kind === "image") {
      const image = images.get(inline.image.src);
      if (!image) continue;
      const size = imageSize(inline.image, image, maxWidth);
      atoms.push({ kind: "image", w: size.width, h: size.height, image });
      continue;
    }
    const full = inline.style.size ?? baseSize(block);
    const raised = inline.style.sup || inline.style.sub;
    const size = raised ? full * 0.7 : full;
    const rise = inline.style.sup ? full * 0.33 : inline.style.sub ? -full * 0.12 : 0;
    const style = block.heading && inline.style.bold === undefined ? { ...inline.style, bold: true } : inline.style;
    for (const part of pdfText(inline.text).split(/( )/)) {
      if (!part) continue;
      atoms.push({ kind: part === " " ? "space" : "word", w: measure(doc, part, style, size), h: full, text: part, style, size, rise });
    }
  }
  return atoms;
}

interface Line { atoms: Atom[]; width: number; hard: boolean }

function breakLines(doc: jsPDF, atoms: Atom[], width: number): Line[] {
  const lines: Line[] = [];
  let line: Atom[] = [];
  let used = 0;
  const end = (hard: boolean) => {
    while (line.length && line[line.length - 1].kind === "space") used -= line.pop()!.w;
    lines.push({ atoms: line, width: used, hard });
    line = [];
    used = 0;
  };
  let i = 0;
  while (i < atoms.length) {
    const atom = atoms[i];
    if (atom.kind === "break") { end(true); i++; continue; }
    if (atom.kind === "space") { if (line.length) { line.push(atom); used += atom.w; } i++; continue; }
    let j = i;
    let chunk = 0;
    while (j < atoms.length && (atoms[j].kind === "word" || atoms[j].kind === "image")) chunk += atoms[j++].w;
    if (line.length && used + chunk > width + 0.01) end(false);
    for (let k = i; k < j; k++) {
      let piece = atoms[k];
      // A single word wider than the line (a long link) is cut where the line ends.
      while (piece.kind === "word" && used + piece.w > width + 0.01 && piece.text!.length > 1) {
        let count = piece.text!.length - 1;
        while (count > 1 && used + measure(doc, piece.text!.slice(0, count), piece.style!, piece.size!) > width) count--;
        if (line.length && used + measure(doc, piece.text!.slice(0, count), piece.style!, piece.size!) > width) { end(false); continue; }
        const head = piece.text!.slice(0, count);
        const rest = piece.text!.slice(count);
        line.push({ ...piece, text: head, w: measure(doc, head, piece.style!, piece.size!) });
        used += line[line.length - 1].w;
        end(false);
        piece = { ...piece, text: rest, w: measure(doc, rest, piece.style!, piece.size!) };
      }
      line.push(piece);
      used += piece.w;
    }
    i = j;
  }
  if (line.length || lines.length === 0) end(true);
  else lines[lines.length - 1].hard = true;
  return lines;
}

// ---------- Tables: cells on a grid, columns sized like a browser sizes them ----------
interface Placed { cell: TableCell; row: number; col: number; colSpan: number; rowSpan: number }

function placeCells(table: TableBlock): { placed: Placed[]; cols: number } {
  const taken: boolean[][] = table.rows.map(() => []);
  const placed: Placed[] = [];
  let cols = 0;
  table.rows.forEach((row, r) => {
    let c = 0;
    for (const cell of row) {
      while (taken[r][c]) c++;
      const rowSpan = Math.min(cell.rowSpan, table.rows.length - r);
      for (let dr = 0; dr < rowSpan; dr++) for (let dc = 0; dc < cell.colSpan; dc++) taken[r + dr][c + dc] = true;
      placed.push({ cell, row: r, col: c, colSpan: cell.colSpan, rowSpan });
      c += cell.colSpan;
      cols = Math.max(cols, c);
    }
  });
  return { placed, cols };
}

/** Widest unbroken line and widest single word of a cell, with its padding. */
function cellExtent(doc: jsPDF, blocks: Block[], images: Images, limit: number): { preferred: number; minimum: number } {
  let preferred = 0;
  let minimum = 0;
  for (const block of blocks) {
    if (block.kind === "table") {
      const inner = columnWidths(doc, block, images, limit);
      preferred = Math.max(preferred, inner.natural);
      minimum = Math.max(minimum, Math.min(inner.natural, limit));
      continue;
    }
    if (block.kind !== "paragraph") continue;
    const indent = block.indent * INDENT;
    let lineWidth = 0;
    let chunk = 0;
    for (const atom of atomsOf(doc, block, images, limit)) {
      if (atom.kind === "break") { preferred = Math.max(preferred, lineWidth + indent); lineWidth = 0; chunk = 0; continue; }
      lineWidth += atom.w;
      chunk = atom.kind === "space" ? 0 : chunk + atom.w;
      minimum = Math.max(minimum, chunk + indent);
    }
    preferred = Math.max(preferred, lineWidth + indent);
  }
  return { preferred: preferred + 2 * CELL_PAD_X + 1, minimum: minimum + 2 * CELL_PAD_X + 1 };
}

export function columnWidths(doc: jsPDF, table: TableBlock, images: Images, width: number): { widths: number[]; natural: number } {
  const { placed, cols } = placeCells(table);
  const preferred = new Array<number>(cols).fill(24);
  const minimum = new Array<number>(cols).fill(24);
  for (const item of placed) {
    if (item.colSpan !== 1) continue;
    const extent = cellExtent(doc, item.cell.blocks, images, width - 2 * CELL_PAD_X);
    preferred[item.col] = Math.max(preferred[item.col], Math.min(extent.preferred, width));
    minimum[item.col] = Math.max(minimum[item.col], Math.min(extent.minimum, width));
  }
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const natural = sum(preferred);
  let widths: number[];
  if (natural <= width) {
    // A drawn table fills the line; a side-by-side row keeps its pieces together and gives the rest to the last one.
    widths = table.borderless
      ? preferred.map((w, i) => (i === cols - 1 ? width - (natural - w) : w))
      : preferred.map((w) => (w * width) / natural);
  } else if (sum(minimum) >= width) {
    widths = minimum.map((w) => (w * width) / sum(minimum));
  } else {
    const share = (width - sum(minimum)) / (natural - sum(minimum));
    widths = minimum.map((w, i) => w + (preferred[i] - w) * share);
  }
  return { widths, natural };
}

// ---------- PDF ----------
/** A part of the page that is never cut in two: a line of text, a table row, a rule or a gap. */
interface Piece { height: number; draw: (y: number) => void; keepWithNext?: boolean; spacer?: boolean }
const gap = (height: number, keepWithNext = false): Piece => ({ height, draw: () => {}, spacer: true, keepWithNext });
const rgb = (hex: string | undefined, fallback: [number, number, number]): [number, number, number] =>
  hex ? [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)] : fallback;

function drawLine(doc: jsPDF, line: Line, x: number, y: number, width: number, height: number, align: Align, textSize: number) {
  const spaces = line.atoms.filter((a) => a.kind === "space").length;
  const stretch = align === "justify" && !line.hard && spaces > 0 ? (width - line.width) / spaces : 0;
  let cx = x + (align === "center" ? (width - line.width) / 2 : align === "right" ? width - line.width : 0);
  const baseline = y + height - textSize * 0.32;
  for (const atom of line.atoms) {
    const w = atom.kind === "space" ? atom.w + stretch : atom.w;
    if (atom.kind === "image") {
      doc.addImage(atom.image!.dataUrl, atom.image!.format === "jpeg" ? "JPEG" : "PNG", cx, baseline - atom.h, atom.w, atom.h, atom.image!.id, "FAST");
    } else {
      const style = atom.style!;
      const ty = baseline - (atom.rise ?? 0);
      const color = rgb(style.color, [0, 0, 0]);
      if (atom.kind === "word") {
        doc.setFont("helvetica", fontStyle(style));
        doc.setFontSize(atom.size!);
        doc.setTextColor(...color);
        doc.text(atom.text!.replace(/\u00a0/g, " "), cx, ty);
        if (style.link) doc.link(cx, ty - atom.size!, w, atom.size! * 1.25, { url: style.link });
      }
      if (style.underline || style.strike) {
        doc.setDrawColor(...color);
        doc.setLineWidth(Math.max(0.4, atom.size! / 18));
        if (style.underline) doc.line(cx, ty + atom.size! * 0.13, cx + w, ty + atom.size! * 0.13);
        if (style.strike) doc.line(cx, ty - atom.size! * 0.28, cx + w, ty - atom.size! * 0.28);
      }
    }
    cx += w;
  }
}

function paragraphPieces(doc: jsPDF, block: ParagraphBlock, images: Images, x: number, width: number, inCell: boolean): Piece[] {
  const left = x + block.indent * INDENT;
  const inner = Math.max(1, width - block.indent * INDENT);
  const size = baseSize(block);
  const lines = breakLines(doc, atomsOf(doc, block, images, inner), inner);
  const keep = !!block.heading;
  const pieces: Piece[] = [];
  if (block.heading) pieces.push(gap(HEADING_BEFORE[block.heading], true));
  lines.forEach((line, index) => {
    const text = Math.max(0, ...line.atoms.filter((a) => a.kind !== "image").map((a) => a.h));
    const picture = Math.max(0, ...line.atoms.filter((a) => a.kind === "image").map((a) => a.h));
    const textSize = text || (picture ? 0 : size);
    const height = Math.max(textSize * 1.4, picture + textSize * 0.32 + (picture ? 2 : 0));
    pieces.push({
      height, keepWithNext: keep,
      draw: (y) => {
        if (block.quote) {
          doc.setDrawColor(190, 190, 190);
          doc.setLineWidth(2);
          doc.line(left - 8, y, left - 8, y + height);
        }
        if (block.marker && index === 0) {
          doc.setFont("helvetica", "normal");
          doc.setFontSize(size);
          doc.setTextColor(0, 0, 0);
          doc.text(block.marker, left - INDENT + 3, y + height - textSize * 0.32);
        }
        drawLine(doc, line, left, y, inner, height, block.align, textSize);
      },
    });
  });
  pieces.push(gap(block.heading ? 6 : block.marker ? 3 : inCell ? 3 : 7, keep));
  return pieces;
}

function tablePieces(doc: jsPDF, table: TableBlock, images: Images, x: number, width: number): Piece[] {
  const { placed } = placeCells(table);
  const { widths } = columnWidths(doc, table, images, width);
  const padX = table.borderless ? 0 : CELL_PAD_X;
  const padY = table.borderless ? 0 : CELL_PAD_Y;
  const offset = (col: number) => widths.slice(0, col).reduce((a, b) => a + b, 0);
  const span = (col: number, count: number) => widths.slice(col, col + count).reduce((a, b) => a + b, 0);
  const total = (list: Piece[]) => list.reduce((sum, piece) => sum + piece.height, 0);

  const cells = placed.map((item, index) => {
    // A side-by-side row leaves a little air between its pieces.
    const lead = table.borderless && item.col > 0 ? 9 : 0;
    let content = blockPieces(doc, item.cell.blocks, images, x + offset(item.col) + padX + lead, span(item.col, item.colSpan) - 2 * padX - lead, true);
    while (content.length && content[0].spacer) content = content.slice(1);
    while (content.length && content[content.length - 1].spacer) content = content.slice(0, -1);
    return { ...item, index, content };
  });

  const heights: number[] = table.rows.map(() => (table.borderless ? 0 : 14));
  for (const cell of cells) if (cell.rowSpan === 1) heights[cell.row] = Math.max(heights[cell.row], total(cell.content) + 2 * padY);
  for (const cell of cells) {
    if (cell.rowSpan === 1) continue;
    const have = heights.slice(cell.row, cell.row + cell.rowSpan).reduce((a, b) => a + b, 0);
    const need = total(cell.content) + 2 * padY;
    if (need > have) heights[cell.row + cell.rowSpan - 1] += need - have;
  }

  const frame = (item: Placed, y: number, height: number) => {
    const cx = x + offset(item.col);
    const cw = span(item.col, item.colSpan);
    if (item.cell.fill) { doc.setFillColor(...rgb(item.cell.fill, [255, 255, 255])); doc.rect(cx, y, cw, height, "F"); }
    if (!table.borderless) { doc.setDrawColor(90, 90, 90); doc.setLineWidth(0.5); doc.rect(cx, y, cw, height, "S"); }
  };
  const fill = (content: Piece[], y: number) => { let cy = y + padY; for (const piece of content) { piece.draw(cy); cy += piece.height; } };

  const pieces: Piece[] = [];
  let row = 0;
  while (row < table.rows.length) {
    // Rows joined by a cell that spans them stay on one page.
    let last = row;
    for (let r = row; r <= last; r++) for (const cell of cells) if (cell.row === r) last = Math.max(last, r + cell.rowSpan - 1);
    const group = cells.filter((cell) => cell.row >= row && cell.row <= last);
    const height = heights.slice(row, last + 1).reduce((a, b) => a + b, 0);
    const first = row;
    if (last === row && height > CONTENT_HEIGHT * 0.9) {
      // A single row taller than a page continues on the next one, each cell from where it stopped.
      const rest = group.map((cell) => [...cell.content]);
      while (rest.some((content) => content.length)) {
        const part = rest.map((content) => {
          const taken: Piece[] = [];
          let h = 0;
          while (content.length && (taken.length === 0 || h + content[0].height <= CONTENT_HEIGHT * 0.9 - 2 * padY)) { h += content[0].height; taken.push(content.shift()!); }
          return taken;
        });
        const partHeight = Math.max(...part.map(total)) + 2 * padY;
        pieces.push({ height: partHeight, draw: (y) => group.forEach((cell, i) => { frame(cell, y, partHeight); fill(part[i], y); }) });
      }
    } else {
      pieces.push({
        height,
        draw: (y) => group.forEach((cell) => {
          const cy = y + heights.slice(first, cell.row).reduce((a, b) => a + b, 0);
          frame(cell, cy, heights.slice(cell.row, cell.row + cell.rowSpan).reduce((a, b) => a + b, 0));
          fill(cell.content, cy);
        }),
      });
    }
    row = last + 1;
  }
  pieces.push(gap(table.borderless ? 4 : 9));
  return pieces;
}

function blockPieces(doc: jsPDF, blocks: Block[], images: Images, x: number, width: number, inCell: boolean): Piece[] {
  return blocks.flatMap((block): Piece[] => {
    if (block.kind === "paragraph") return paragraphPieces(doc, block, images, x, width, inCell);
    if (block.kind === "table") return tablePieces(doc, block, images, x, width);
    return [
      gap(4),
      { height: 1.5, draw: (y) => { doc.setDrawColor(...rgb(block.color, [170, 170, 170])); doc.setLineWidth(block.color ? 1.5 : 0.75); doc.line(x, y + 0.75, x + width, y + 0.75); } },
      gap(9),
    ];
  });
}

async function buildPdf(blocks: Block[], images: Images): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pieces = blockPieces(doc, blocks, images, PAGE.margin, CONTENT_WIDTH, false);
  const top = PAGE.margin;
  const bottom = PAGE.height - PAGE.margin;
  let y = top;
  pieces.forEach((piece, index) => {
    if (piece.spacer) { if (y > top) y += piece.height; return; }
    let need = piece.height;
    if (piece.keepWithNext && !pieces[index - 1]?.keepWithNext) {
      let next = index + 1;
      while (pieces[next] && (pieces[next].keepWithNext || pieces[next].spacer)) need += pieces[next++].height;
      if (pieces[next]) need += pieces[next].height;
    }
    if (y > top && (y + need > bottom + 0.01) && (need <= CONTENT_HEIGHT || y + piece.height > bottom + 0.01)) { doc.addPage(); y = top; }
    piece.draw(y);
    y += piece.height;
  });
  return doc.output("blob");
}

// ---------- Word ----------
async function buildDocx(blocks: Block[], images: Images): Promise<Blob> {
  const [docx, { jsPDF }] = await Promise.all([import("docx"), import("jspdf")]);
  const ruler = new jsPDF({ unit: "pt", format: "a4" });
  const twips = (points: number) => Math.round(points * 20);
  const none = { style: docx.BorderStyle.NONE, size: 0, color: "auto" };
  const noBorders = { top: none, bottom: none, left: none, right: none };
  const alignment = { left: docx.AlignmentType.LEFT, center: docx.AlignmentType.CENTER, right: docx.AlignmentType.RIGHT, justify: docx.AlignmentType.BOTH };
  const headings = { 1: docx.HeadingLevel.HEADING_1, 2: docx.HeadingLevel.HEADING_2, 3: docx.HeadingLevel.HEADING_3, 4: docx.HeadingLevel.HEADING_4 };

  const paragraphOf = (block: ParagraphBlock, width: number, inCell: boolean) => {
    const inner = Math.max(1, width - block.indent * INDENT);
    const children: any[] = block.marker ? [new docx.TextRun({ text: `${block.marker}\t` })] : [];
    for (const inline of block.inlines) {
      if (inline.kind === "break") { children.push(new docx.TextRun({ break: 1 })); continue; }
      if (inline.kind === "image") {
        const image = images.get(inline.image.src);
        if (!image) continue;
        const size = imageSize(inline.image, image, inner);
        children.push(new docx.ImageRun({
          type: image.format === "jpeg" ? "jpg" : "png", data: image.bytes,
          transformation: { width: Math.round(size.width / PX), height: Math.round(size.height / PX) },
          altText: inline.image.alt ? { name: inline.image.alt, title: inline.image.alt, description: inline.image.alt } : undefined,
        }));
        continue;
      }
      const style = inline.style;
      const run = new docx.TextRun({
        text: inline.text, bold: style.bold, italics: style.italic, strike: style.strike,
        underline: style.underline ? {} : undefined, superScript: style.sup, subScript: style.sub,
        color: style.color, size: style.size ? Math.round(style.size * 2) : undefined,
      });
      children.push(style.link ? new docx.ExternalHyperlink({ link: style.link, children: [run] }) : run);
    }
    return new docx.Paragraph({
      children,
      alignment: alignment[block.align],
      heading: block.heading ? headings[block.heading] : undefined,
      indent: block.indent ? { left: twips(block.indent * INDENT), hanging: block.marker ? twips(INDENT) : 0 } : undefined,
      spacing: { before: block.heading ? twips(HEADING_BEFORE[block.heading]) : 0, after: twips(block.heading ? 6 : block.marker ? 3 : inCell ? 3 : 7) },
      border: block.quote ? { left: { style: docx.BorderStyle.SINGLE, size: 12, color: "BEBEBE", space: 8 } } : undefined,
    });
  };

  const tableOf = (table: TableBlock, width: number): any => {
    const { placed } = placeCells(table);
    const { widths } = columnWidths(ruler, table, images, width);
    const padX = table.borderless ? 0 : CELL_PAD_X;
    const span = (col: number, count: number) => widths.slice(col, col + count).reduce((a, b) => a + b, 0);
    return new docx.Table({
      layout: docx.TableLayoutType.FIXED,
      width: { size: twips(width), type: docx.WidthType.DXA },
      columnWidths: widths.map(twips),
      borders: table.borderless ? { ...noBorders, insideHorizontal: none, insideVertical: none } : undefined,
      rows: table.rows.map((_row, r) => new docx.TableRow({
        cantSplit: false,
        children: placed.filter((item) => item.row === r).map((item) => {
          const cellWidth = span(item.col, item.colSpan);
          const lead = table.borderless && item.col > 0 ? 9 : 0;
          const content = childrenOf(item.cell.blocks, cellWidth - 2 * padX - lead, true);
          // Word needs a paragraph in every cell, and after a table inside a cell.
          if (!content.length || content[content.length - 1] instanceof docx.Table) content.push(new docx.Paragraph({ children: [] }));
          return new docx.TableCell({
            children: content,
            columnSpan: item.colSpan > 1 ? item.colSpan : undefined,
            rowSpan: item.rowSpan > 1 ? item.rowSpan : undefined,
            width: { size: twips(cellWidth), type: docx.WidthType.DXA },
            shading: item.cell.fill ? { fill: item.cell.fill, type: docx.ShadingType.CLEAR, color: "auto" } : undefined,
            margins: { top: twips(padY(table)), bottom: twips(padY(table)), left: twips(padX + lead), right: twips(padX) },
            borders: table.borderless ? noBorders : undefined,
          });
        }),
      })),
    });
  };
  const padY = (table: TableBlock) => (table.borderless ? 0 : CELL_PAD_Y);

  const childrenOf = (list: Block[], width: number, inCell: boolean): any[] => list.flatMap((block) => {
    if (block.kind === "paragraph") return [paragraphOf(block, width, inCell)];
    if (block.kind === "table") return [tableOf(block, width), ...(inCell ? [] : [new docx.Paragraph({ children: [], spacing: { after: 0, line: 120 } })])];
    return [new docx.Paragraph({
      children: [],
      spacing: { before: 0, after: twips(9), line: 80 },
      border: { bottom: { style: docx.BorderStyle.SINGLE, size: block.color ? 12 : 6, color: block.color ?? "AAAAAA", space: 1 } },
    })];
  });

  const headingStyle = (level: 1 | 2 | 3 | 4) => ({
    run: { font: "Arial", size: HEADING_SIZE[level] * 2, bold: true, color: "000000" },
    paragraph: { spacing: { before: twips(HEADING_BEFORE[level]), after: twips(6) } },
  });
  const file = new docx.Document({
    styles: {
      default: {
        document: { run: { font: "Arial", size: BODY_SIZE * 2 } },
        heading1: headingStyle(1), heading2: headingStyle(2), heading3: headingStyle(3), heading4: headingStyle(4),
      },
    },
    sections: [{
      properties: { page: { size: { width: twips(PAGE.width), height: twips(PAGE.height) }, margin: { top: twips(PAGE.margin), bottom: twips(PAGE.margin), left: twips(PAGE.margin), right: twips(PAGE.margin) } } },
      children: childrenOf(blocks, CONTENT_WIDTH, false),
    }],
  });
  return docx.Packer.toBlob(file);
}

// ---------- Download ----------
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export const minuteFileName = (title: string, extension: string) =>
  `PV_${(title || "Proces-verbal").replace(/[\\/:*?"<>|]+/g, "").trim().replace(/\s+/g, "_").slice(0, 120)}.${extension}`;

/** Builds the PDF or Word file of the minutes; `missingImages` counts pictures that could not be read. */
export async function buildMinuteFile(content: string, format: "pdf" | "docx"): Promise<{ blob: Blob; missingImages: number }> {
  const blocks = parseMinuteHtml(content);
  const { images, missing } = await loadImages(blocks);
  const blob = format === "pdf" ? await buildPdf(blocks, images) : await buildDocx(blocks, images);
  return { blob, missingImages: missing };
}
