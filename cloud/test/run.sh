#!/bin/sh
# Applies the LUMIO cloud migration to a fresh local Postgres database (with stand-ins for
# Supabase's auth and realtime schemas) and runs the row-level-security and sync tests.
# Usage: cloud/test/run.sh   (needs psql and a local Postgres; set PSQL to override)
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
PSQL="${PSQL:-psql}"
DB="lumio_cloud_test_$$"
$PSQL -q -c "create database $DB" postgres
trap '$PSQL -q -c "drop database if exists $DB" postgres' EXIT
$PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "$DIR/stubs.sql"
for f in "$DIR"/../supabase/migrations/*.sql; do $PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f"; done
out=$($PSQL -q -v ON_ERROR_STOP=1 -d "$DB" -f "$DIR/rls.test.sql" 2>&1) || { echo "$out" | grep -E "ERROR|psql:"; exit 1; }
echo "$out" | grep "passed"
