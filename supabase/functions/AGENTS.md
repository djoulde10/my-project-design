# Minutes templates: pictures

- Template pictures are size-capped `data:` PNG, JPEG or GIF bytes built only by `safeImageTag` (`_shared/templateStructure.ts`), never links, so a template cannot make a reader's browser call another site.
- `generate-pv` shows the writer one marker per picture (`splitTemplateImages`) and `restoreTemplateImages` puts the originals back and removes any other picture, so a model can neither alter a picture nor add one.
- Word pictures, page header and footer included, are read in `parse-template/docx.ts` at the size and side Word shows them.
