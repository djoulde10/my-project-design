# Minutes templates: pictures

- Template pictures are size-capped `data:` PNG, JPEG or GIF bytes built only by `safeImageTag` (`_shared/templateStructure.ts`), never links, so a template cannot make a reader's browser call another site.
- `generate-pv` shows the writer one marker per picture (`splitTemplateImages`) and `restoreTemplateImages` puts the originals back and removes any other picture, so a model can neither alter a picture nor add one.
- Word pictures, page header and footer included, are read in `parse-template/docx.ts` at the size and side Word shows them.

# Transcript correction

- Transcript correction runs in `optimize-transcript` on small batches the browser sends in turn, so a long meeting never hits a request time limit; the server keeps a corrected turn only if `acceptCorrection` passes and names a voice only after a directory member, so the model cannot rewrite or invent speech.

# Governance modules

- Document search stores extracted text in `document_contents`, whose read policy requires access to the source document; only server code writes it, so indexing cannot grant access.
- Proxy validity and fiscal-year locks live in database triggers, not UI conditions, so direct calls obey the same rules.
- The daily reminder callback authenticates with the generated cron helper and claims a unique per-member/session/kind log row before sending, so concurrent executions do not duplicate an email.

# Paid routes

- Routes that spend on transcription or AI call `isActiveAccount` (`_shared/activeAccount.ts`) after the token check, because a token outlives a suspension.
