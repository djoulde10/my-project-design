// Excel evaluates formulas even inside quoted CSV cells.
export function encodeCSVCell(value: unknown): string {
  const text = String(value ?? "");
  const safe = /^[\s\u0000-\u001f]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)
    ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}