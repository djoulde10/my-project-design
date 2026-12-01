#!/usr/bin/env bash
# Assemble toutes les migrations, dans l'ordre, en un seul fichier SQL
# (tables, règles d'accès, fonctions, déclencheurs, espaces de fichiers).
# Usage : bash deploy/build-schema.sh  →  deploy/schema.sql
set -euo pipefail
cd "$(dirname "$0")/.."
out="deploy/schema.sql"
: > "$out"
for file in $(ls supabase/migrations/*.sql | sort); do
  printf '\n-- ===== %s =====\n' "$(basename "$file")" >> "$out"
  cat "$file" >> "$out"
  printf '\n' >> "$out"
done
echo "Écrit : $out ($(ls supabase/migrations/*.sql | wc -l) migrations)"
