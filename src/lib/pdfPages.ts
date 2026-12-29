import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import { pdfText } from "@/lib/minuteExport";

export const PAGE_WIDTH = 595.28;
export const PAGE_HEIGHT = 841.89;
const MARGIN = 56;
const INK = rgb(0.1, 0.12, 0.18);
const MUTED = rgb(0.4, 0.43, 0.5);
const LINE = rgb(0.82, 0.84, 0.88);

export const htmlToPlainText = (html: string | null | undefined) => {
  if (!html) return "";
  const holder = new DOMParser().parseFromString(html.replace(/<(br|\/p|\/li|\/div|\/h[1-6])[^>]*>/gi, "$&\n"), "text/html");
  return (holder.body.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
};

/** Lines of `text` that fit `width`, keeping its own line breaks. */
export function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of pdfText(text).split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width || !line) line = candidate;
      else { lines.push(line); line = word; }
    }
    lines.push(line);
  }
  return lines;
}

interface TextOptions { size?: number; bold?: boolean; color?: RGB; indent?: number; gap?: number; align?: "left" | "center" }

/** Writes headings, paragraphs and simple rows down A4 pages, adding pages as it goes. */
export class PageWriter {
  page!: PDFPage;
  y = 0;
  private constructor(readonly doc: PDFDocument, readonly regular: PDFFont, readonly bold: PDFFont) {}

  static async create(doc?: PDFDocument) {
    const target = doc ?? (await PDFDocument.create());
    const writer = new PageWriter(target, await target.embedFont(StandardFonts.Helvetica), await target.embedFont(StandardFonts.HelveticaBold));
    writer.newPage();
    return writer;
  }

  get width() { return PAGE_WIDTH - 2 * MARGIN; }

  newPage() {
    this.page = this.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    this.y = PAGE_HEIGHT - MARGIN;
  }

  private ensure(height: number) {
    if (this.y - height < MARGIN + 18) this.newPage();
  }

  gap(height = 10) { this.y -= height; }

  text(text: string, options: TextOptions = {}) {
    const { size = 10.5, bold = false, color = INK, indent = 0, gap = 4, align = "left" } = options;
    const font = bold ? this.bold : this.regular;
    const leading = size * 1.38;
    for (const line of wrapText(text, font, size, this.width - indent)) {
      this.ensure(leading);
      this.y -= leading;
      const x = align === "center" ? MARGIN + (this.width - font.widthOfTextAtSize(line, size)) / 2 : MARGIN + indent;
      this.page.drawText(line, { x, y: this.y, size, font, color });
    }
    this.y -= gap;
  }

  heading(text: string, size = 15) {
    this.ensure(size * 3);
    this.gap(6);
    this.text(text, { size, bold: true, gap: 6 });
  }

  muted(text: string, options: TextOptions = {}) { this.text(text, { size: 9, color: MUTED, ...options }); }

  rule() {
    this.ensure(10);
    this.y -= 6;
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: PAGE_WIDTH - MARGIN, y: this.y }, thickness: 0.6, color: LINE });
    this.y -= 6;
  }

  /** One table row; `shares` are the column widths as fractions of the page width. */
  row(cells: string[], shares: number[], options: { bold?: boolean; size?: number } = {}) {
    const { bold = false, size = 9 } = options;
    const font = bold ? this.bold : this.regular;
    const leading = size * 1.35;
    const widths = shares.map((share) => share * this.width);
    const wrapped = cells.map((cell, i) => wrapText(cell || "—", font, size, widths[i] - 8));
    const height = Math.max(...wrapped.map((lines) => lines.length)) * leading + 8;
    this.ensure(height);
    let x = MARGIN;
    wrapped.forEach((lines, i) => {
      lines.forEach((line, n) => this.page.drawText(line, { x: x + 2, y: this.y - 4 - (n + 1) * leading + 3, size, font, color: INK }));
      x += widths[i];
    });
    this.y -= height;
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: PAGE_WIDTH - MARGIN, y: this.y }, thickness: bold ? 0.9 : 0.4, color: LINE });
  }
}

/** Page x / n and a label at the foot of every page, including pages copied from other files. */
export async function numberPages(doc: PDFDocument, label: string) {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  pages.forEach((page, index) => {
    const { width } = page.getSize();
    const text = pdfText(`${label} — page ${index + 1} / ${pages.length}`);
    page.drawText(text, { x: (width - font.widthOfTextAtSize(text, 8)) / 2, y: 22, size: 8, font, color: MUTED });
  });
}

/** Appends every page of a PDF file; false when the file cannot be read (damaged or protected). */
export async function appendPdf(doc: PDFDocument, bytes: ArrayBuffer | Uint8Array): Promise<boolean> {
  try {
    const source = await PDFDocument.load(bytes);
    const pages = await doc.copyPages(source, source.getPageIndices());
    pages.forEach((page) => doc.addPage(page));
    return pages.length > 0;
  } catch {
    return false;
  }
}

/** Appends a PNG or JPEG picture on its own page, fitted inside the margins. */
export async function appendImage(doc: PDFDocument, bytes: ArrayBuffer, type: "png" | "jpeg"): Promise<boolean> {
  try {
    const image = type === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    const scale = Math.min((PAGE_WIDTH - 2 * MARGIN) / image.width, (PAGE_HEIGHT - 2 * MARGIN) / image.height, 1);
    const page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    page.drawImage(image, {
      x: (PAGE_WIDTH - image.width * scale) / 2, y: (PAGE_HEIGHT - image.height * scale) / 2,
      width: image.width * scale, height: image.height * scale,
    });
    return true;
  } catch {
    return false;
  }
}

export const pdfBlob = async (doc: PDFDocument) => new Blob([(await doc.save()).buffer as ArrayBuffer], { type: "application/pdf" });
export const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, "").trim().replace(/\s+/g, "_").slice(0, 120);
