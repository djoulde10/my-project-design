# GrigraBoard

Plateforme de gestion de la gouvernance : sessions, ordres du jour,
procès-verbaux, résolutions, actions et documents des organes de gouvernance.

## Développement

```bash
npm install
npm run dev      # http://localhost:8080
npx vitest run   # tests
```

Les variables `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` et
`VITE_SUPABASE_PROJECT_ID` sont lues dans `.env`.

## Structure

- `src/` — application web (React, Vite, Tailwind).
- `supabase/migrations/` — structure de la base, règles d'accès, fonctions.
- `supabase/functions/` — fonctions serveur (IA, convocations, e-mails, API).
- `deploy/` — hébergement autonome : voir [deploy/README.md](deploy/README.md).
