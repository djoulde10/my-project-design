// What can be read from a stored document, and how its text is kept for search.

export type DocumentKind = "pdf" | "docx" | "text" | "html" | "image" | "unsupported";

export const MAX_INDEXED_CHARS = 400_000;
export const MAX_INDEX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_OCR_BYTES = 8 * 1024 * 1024;
/** Below this many letters a file is treated as a scan with no text layer. */
export const MIN_READABLE_CHARS = 30;

const KINDS: Record<string, DocumentKind> = {
  pdf: "pdf", docx: "docx", txt: "text", md: "text", csv: "text", html: "html", htm: "html",
  png: "image", jpg: "image", jpeg: "image", webp: "image",
};

export function documentKind(filePath: string): DocumentKind {
  const extension = filePath.split(".").pop()?.toLowerCase() ?? "";
  return KINDS[extension] ?? "unsupported";
}

export function imageMime(filePath: string): string {
  const extension = filePath.split(".").pop()?.toLowerCase() ?? "";
  return extension === "png" ? "image/png" : extension === "webp" ? "image/webp" : "image/jpeg";
}

/** Text as stored for search: no control characters, tidy spacing, bounded length. */
export function normalizeDocumentText(text: string): string {
  return text
    // deno-lint-ignore no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_INDEXED_CHARS);
}

export const htmlToText = (html: string) =>
  html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

export const hasReadableText = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "").length >= MIN_READABLE_CHARS;
