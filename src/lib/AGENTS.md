# PV file exports

- PDF and Word exports are drawn from one reading of the stored HTML (`minuteDocument.ts`) by `minuteExport.ts`, which adds nothing to a formatted PV, so both files keep the same blocks, tables and pictures as the screen.
- The PDF export measures text with its own per-letter widths (`measure`), never `getTextWidth`, because jsPDF's kerned widths differ from what PDF readers draw.

# Governance exports

- Board packs and annual registers assemble PDFs in the browser with the caller's storage rights; unsupported or unreadable attachments must be named, not silently omitted.
