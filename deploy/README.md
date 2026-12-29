# Héberger GrigraBoard sans Lovable

Ce dossier contient tout ce qu'il faut pour faire tourner la plateforme sur
votre propre infrastructure. Le code de l'application n'a plus besoin d'être
modifié : tout se règle par des variables de configuration.

## Ce que l'application attend

| Élément | Rôle | Remplaçant hors Lovable |
| --- | --- | --- |
| Base PostgreSQL + comptes + fichiers + temps réel | Données, connexion, documents, mises à jour en direct | Projet Supabase (supabase.com) ou Supabase auto-hébergé (Docker) |
| Fonctions serveur (`supabase/functions/`) | IA, convocations, e-mails, API publique | Edge Functions du même projet Supabase |
| IA | Assistant, génération et analyse de PV, convocations | Votre clé d'un fournisseur compatible OpenAI (`AI_API_KEY`) |
| E-mails | Convocations | Votre compte Resend (`RESEND_API_KEY`) |
| Voix | Transcription et lecture des PV | Votre compte ElevenLabs (`ELEVENLABS_API_KEY`) |
| Application web | Interface | N'importe quel hébergement de fichiers statiques (`deploy/Dockerfile`) |

**PostgreSQL ou MySQL ?** La plateforme repose sur des fonctions propres à
PostgreSQL (règles d'accès par ligne, déclencheurs de validation des PV,
temps réel). Avec PostgreSQL + Supabase, rien n'est à réécrire. MySQL
imposerait de réécrire l'accès aux données, la sécurité et la connexion.

## Étapes

### 1. Récupérer vos données depuis Lovable

1. **Base et comptes** : Plus → Base de données → Gérer → Paramètres →
   Exporter les données. L'export contient la structure, les données et les
   comptes avec leurs mots de passe chiffrés (les utilisateurs gardent leur
   mot de passe). Un export par 24 h.
2. **Fichiers** : Plus → Stockage, télécharger le contenu de
   `company-logos`, `session-documents`, `pv-templates` et `meeting-audio`.
   Ils ne sont pas dans l'export de la base.
3. **Code** : connecter le projet à GitHub (Paramètres du projet → Git) ou
   télécharger le code.

### 2. Créer le nouvel environnement

Créez un projet Supabase (hébergé ou auto-hébergé avec le dossier `docker/`
officiel du dépôt `supabase/supabase`), puis installez l'outil en ligne de
commande `supabase`.

```bash
supabase link --project-ref <reference_du_nouveau_projet>
```

### 3. Installer la base

Deux possibilités, à ne pas cumuler :

- **Avec vos données** : restaurer l'export de l'étape 1 dans la nouvelle
  base en suivant les instructions fournies avec l'export.
- **Base vide** : rejouer les 78 migrations du projet.

  ```bash
  supabase db push
  # ou, pour un seul fichier SQL : bash deploy/build-schema.sh
  ```

Renvoyez ensuite les fichiers téléchargés dans les quatre espaces de
stockage du même nom, en conservant les chemins (`<id_organisation>/...`).

### 4. Publier les fonctions serveur

```bash
cp deploy/.env.example deploy/functions.env   # garder la partie 2, remplir les valeurs
supabase secrets set --env-file deploy/functions.env
supabase functions deploy
```

`supabase/config.toml` contient encore la référence du projet actuel :
`supabase link` la remplace par la vôtre.

### 5. Publier l'application web

```bash
docker build -f deploy/Dockerfile \
  --build-arg VITE_SUPABASE_URL=https://api.votre-domaine.com \
  --build-arg VITE_SUPABASE_PUBLISHABLE_KEY=<cle_publique> \
  --build-arg VITE_SUPABASE_PROJECT_ID=<reference> \
  -t grigraboard-web .
docker run -d -p 80:80 grigraboard-web
```

Sans Docker : renseigner les trois variables `VITE_…` dans `.env`, lancer
`npm ci && npm run build`, puis servir le dossier `dist/` en renvoyant toute
adresse inconnue vers `index.html` (voir `deploy/nginx.conf`).

### Netlify : déployer uniquement main

Le fichier `netlify.toml` annule les déploiements de branches secondaires et
les aperçus de demandes de fusion. Seul le contexte de production sur la
branche `main` est autorisé. Une seconde vérification avant compilation
bloque aussi les autres branches lorsque Netlify contourne le contrôle
initial (par exemple avec un build hook).

Sur `main`, les modifications limitées à la documentation, aux tests, aux
migrations et aux fonctions serveur ne relancent pas l'application web.
Les fichiers de l'interface, les dépendances, la configuration et les chemins
inconnus relancent la compilation. Sans historique de comparaison utilisable,
la compilation est conservée par prudence. Les fonctions et migrations
restent à déployer séparément lorsqu'elles changent.

**À régler une fois dans le compte Netlify** (ces options ne sont pas
définissables dans `netlify.toml`) :

1. Ouvrir **Project configuration → Build & deploy → Continuous deployment →
   Branches and deploy contexts** (le libellé peut varier selon l'interface).
2. Choisir **Production branch : main**.
3. Choisir **Branch deploys : None**.
4. Désactiver **Deploy Previews**.
5. Supprimer les build hooks inutilisés : ceux-ci contournent le contrôle
   initial et peuvent donc relancer inutilement la production sur `main`.

Cette configuration doit être présente sur `main` pour s'appliquer à la
production. Les branches anciennes doivent aussi recevoir cette
configuration ou être désactivées dans Netlify. Les anciens déploiements
déjà publiés ne sont pas supprimés par cette règle. Une publication manuelle
de fichiers ou un autre site Netlify ne sont pas contrôlés par ce fichier.
La consommation réelle se vérifie dans **Usage & billing** ; le nombre de
commits ne permet pas à lui seul de mesurer les crédits utilisés.

### 6. Réglages à refaire à la main

Ils ne sont ni dans le code ni dans l'export :

- Connexion : adresse du site et adresses de redirection autorisées, envoi
  des e-mails de connexion (SMTP), connexion Google si vous l'utilisez.
- Resend : vérifier votre nom de domaine pour envoyer à tous les
  destinataires (`EMAIL_FROM`).
- Les e-mails de convocation n'affichent le lien de visioconférence que s'il pointe vers un service connu
  (Zoom, Teams, Google Meet, Webex, Whereby, GoToMeeting, Jitsi). Ajoutez vos propres domaines dans
  `MEETING_LINK_HOSTS` ; sinon le lien reste consultable dans la convocation en ligne.
- Nom de domaine et certificat HTTPS.

### 7. Nettoyage facultatif

Une fois hors Lovable, ces éléments ne servent plus et peuvent être retirés
sans autre modification :

```bash
npm uninstall lovable-tagger @lovable.dev/ai-gateway
rm -rf supabase/functions/_shared/ai-gateway
```

Retirez aussi la ligne `import type {} from "../_shared/ai-gateway/models.d.ts";`
dans `ai-assistant`, `generate-pv` et `optimize-transcript`, ainsi que la branche
« lovable » de ces trois fonctions. `src/integrations/supabase/previewAuthStorage.ts` ne s'active
que dans l'aperçu Lovable et reste inoffensif ailleurs.

## Vérifications après bascule

1. Connexion avec un compte existant.
2. Ouverture d'un document et d'un PV.
3. Question à l'assistant IA et génération d'un PV.
4. Envoi d'une convocation et ouverture du lien reçu.
5. Validation d'un PV dans une fenêtre, mise à jour visible dans une autre.

## Modules de gouvernance : rappels et recherche

- `send-session-reminders` s'exécute chaque matin à 07 h 12 UTC. Sur Lovable, la tâche gérée `session-reminders-daily` l'appelle automatiquement. Hors Lovable, programmez un appel POST quotidien à cette fonction avec `Authorization: Bearer <votre secret de planification>` ; définissez le même secret dans `LOVABLE_CRON_SECRET`. Ne fournissez jamais la clé service au planificateur.
- Les rappels partent à J-3 et J-1, aux membres dont la convocation a été envoyée, uniquement pour les séances validées et publiées d'une organisation active. Le journal `session_reminders` évite les doublons ; un échec est conservé sans relance automatique. Une exécution traite au maximum 300 destinataires.
- `index-document` lit PDF avec texte, DOCX, TXT, Markdown, CSV, HTML et scans/images. Les fichiers sont lus avec les droits de l'appelant ; le texte est accessible seulement aux lecteurs du document. La recherche est PostgreSQL plein texte en français. Limites : 20 Mo par fichier, OCR 8 Mo, texte 400 000 caractères. OCR utilise l'IA configurée (SDK sur Lovable, fournisseur propre hors Lovable). Le fournisseur propre doit accepter les PDF et images. Les images incorporées dans un DOCX ne passent pas par OCR.
- Le dossier de séance assemble l'ordre du jour et les pièces PDF/PNG/JPEG ; les autres formats ou PDF protégés sont signalés dans une liste, non convertis automatiquement.
- Clôture d'exercice : année civile UTC. La clôture verrouille les séances, ordres du jour, PV et résolutions de l'année, avec contrôle en base. Un validateur de PV ou administrateur peut la rouvrir, avec inscription au journal d'audit.
