# Security architecture

- Shared CSV exports encode every cell through the formula-neutralizing helper so user data cannot become spreadsheet commands.
- Document views fetch storage bytes with the current session instead of issuing bearer links so subsequent requests recheck access.
- Edge request validation lives in dependency-free shared helpers so malicious message roles and cross-tenant file paths can be tested without calling external services.
- Minute approval transitions are enforced by a database trigger, not interface visibility, so direct requests cannot bypass approval.
- Assistant and minute-generation gateway calls use the server SDK with generated contracts so payload roles and streamed responses remain typed.

# Portability

- Edge functions pick their AI, e-mail and public-URL targets through `supabase/functions/_shared/providers.ts`, never from hard-coded Lovable endpoints or keys, so the same code runs self-hosted from environment variables alone.
- The gateway SDK is loaded with a dynamic import inside the Lovable branch only, so a self-hosted runtime never needs the package.
- Frontend backend URLs derive from `VITE_SUPABASE_URL`, not from the project id, so a self-hosted domain works.
- `lovable-tagger` is loaded optionally in `vite.config.ts` so removing the package does not break the build.
- Self-hosting material lives in `deploy/`; update `deploy/.env.example` and `deploy/README.md` whenever a function reads a new secret.