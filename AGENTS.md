# Security architecture

- Shared CSV exports encode every cell through the formula-neutralizing helper so user data cannot become spreadsheet commands.
- Document views fetch storage bytes with the current session instead of issuing bearer links so subsequent requests recheck access.
- Edge request validation lives in dependency-free shared helpers so malicious message roles and cross-tenant file paths can be tested without calling external services.
- Minute approval transitions are enforced by a database trigger, not interface visibility, so direct requests cannot bypass approval.
- Assistant and minute-generation gateway calls use the server SDK with generated contracts so payload roles and streamed responses remain typed.

- `my_company_id()` returns a company only for an active profile in an active organisation, so every company-scoped policy drops suspended accounts without its own status test.
- Rules about who may set a value (resolution outcome by a `valider_pv` holder, API key scopes within the creator's rights, no self-grant, no self member activation) live in database triggers and restrictive policies, so the public API and direct requests obey them too.
- Model calls receive caller text only as user-role data, and branding or page context only from server-side records or allowlists (`_shared/securityInputs.ts`), so a request cannot write instructions.
- Service-role writes check every referenced id against the caller's company (`TENANT_REFERENCES`); where a table policy already expresses the right, the function writes with the caller's client instead.
- `has_role`, `is_super_admin`, `is_platform_admin` and `has_admin_capability` only return true for an active profile, so suspending an account removes its administrator rights in every policy at once.
- The « Membre de la Direction » limit to audit-committee material is a restrictive read policy (`session_open_to_caller`, `action_open_to_caller`), not a screen filter, so direct requests obey it.
- Full `profiles` rows are readable only by the owner, user managers and platform admins; screens that show a colleague's name read `company_directory()` through `src/lib/companyDirectory.ts`, and policies test colleagues with `is_company_colleague` / `company_uses_role`.
- Convocation e-mails link only to allowlisted videoconference hosts (`trustedMeetingUrl`, extendable with `MEETING_LINK_HOSTS`), so a session editor cannot mail arbitrary links.

# Portability

- Edge functions pick their AI, e-mail and public-URL targets through `supabase/functions/_shared/providers.ts`, never from hard-coded Lovable endpoints or keys, so the same code runs self-hosted from environment variables alone.
- The gateway SDK is loaded with a dynamic import inside the Lovable branch only, so a self-hosted runtime never needs the package.
- Frontend backend URLs derive from `VITE_SUPABASE_URL`, not from the project id, so a self-hosted domain works.
- `lovable-tagger` is loaded optionally in `vite.config.ts` so removing the package does not break the build.
- Self-hosting material lives in `deploy/`; update `deploy/.env.example` and `deploy/README.md` whenever a function reads a new secret.

# Design system

- Status and category colours come from the semantic tokens (`success`, `warning`, `info`, `destructive`) and the matching `Badge` variants, never Tailwind palette classes, so company colour overrides and dark mode stay consistent.
- Brand panels (sign-in side panel, dashboard header) use the `.surface-brand` class from `src/index.css` so they follow the organisation's primary colour.
- Sidebar hover and active states are built from `sidebar-foreground` opacity, not `sidebar-accent`, so they stay legible on any custom sidebar colour.
- Every screen's heading is an `<h1 className="page-title">` followed directly by its one-line description `<p>`; the class in `src/index.css` owns size, weight and icon colour so headings never drift apart.
- Card padding comes from the `--card-pad` variable, never responsive padding classes on the Card primitives, so a page's own padding class (such as `p-0` for a flush table) applies at every screen size.
- Dialog height limit and scrolling live in the `DialogContent` primitive, so every form fits laptop and phone screens; pages only set a max width.

# App state

- `useAppData().loading` stays true until the loaded data belongs to the signed-in user, so route guards never decide access from the previous empty state.
- A repeated auth event for the same account keeps the same `user` object and refreshes app data silently, so returning to the tab (file picker, token refresh) never swaps an open page or dialog for the skeleton.

# Transcription

- Uploaded recordings are transcribed from their storage path through a short-lived link created with the caller's rights, so meeting length is not bound by request size; `transcribe-audio` falls back to reading the stored file itself when the link fails, and still accepts a form upload so already-published screens keep working.
- Speaker turns, timecodes and recogniser key terms are built in `supabase/functions/_shared/transcript.ts`; the minutes writer receives speakers without times and its output passes `stripTimecodes`, so no recording time reaches a PV or summary.
- Once a recording is stored, its import job is kept on the device (`src/lib/pendingAudioImport.ts`) until the minutes draft exists, so an interrupted import resumes from the stored file instead of a new upload.
- Transcript correction runs in `optimize-transcript` on small batches the browser sends in turn, so a long meeting never hits a request time limit; the server keeps a corrected turn only if `acceptCorrection` passes and names a voice only after a directory member, so the model cannot rewrite or invent speech.

# Minutes templates

- A template is stored as its own cleaned HTML (`_shared/templateStructure.ts`, no model call) and loaded by id in `generate-pv`, so the PV reproduces it block by block with no branding header.
- PV text consumers (AI, exports, audit log) drop pictures with `withoutImages`; rules: `supabase/functions/AGENTS.md`.
