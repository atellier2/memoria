#!/usr/bin/env bash
# Rejoue toutes les migrations sur une base neuve puis exécute les tests.
# Connexion via les variables libpq habituelles (PGHOST, PGPORT, PGUSER...),
# avec un superutilisateur. Usage : supabase/tests/run.sh [nom_de_base]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
db="${1:-memoria_test}"
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"
psql_q() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }

psql_q -d postgres -c "drop database if exists $db" -c "create database $db"
psql_q -d "$db" -f "$here/00_supabase_stub.sql"
for migration in "$here"/../migrations/*.sql; do
  name="$(basename "$migration" .sql)"
  before="$here/before_${name%%_*}.sql"
  [ -f "$before" ] && psql_q -d "$db" -o /dev/null -f "$before"
  psql_q -d "$db" -f "$migration"
done
psql_q -d "$db" -o /dev/null -f "$here/rules_test.sql"
echo "Tous les tests de la base passent."
