#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
# No connection settings or credentials inherited from the portal or developer.
for name in ${!PG@}; do unset "$name"; done
PGHOST=$(mktemp -d "${TMPDIR:-/tmp}/crm08.XXXXXXXX")
export LC_ALL=C PGHOST PGPORT=5432 PGUSER=fixture
export PGDATA="$PGHOST/data"
echo "Private test directory $PGHOST"
initdb -D "$PGDATA" -U fixture -E UTF8 --locale=C --auth-local=trust --auth-host=reject >/dev/null
cleanup() {
  pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null || return
  if [[ -n "$PGHOST" && "$PGHOST" == */crm08.???????? ]]; then rm -rf -- "$PGHOST"; fi
}
trap cleanup EXIT
pg_ctl -D "$PGDATA" -l "$PGHOST/server.log" -o "-k $PGHOST -c listen_addresses='' -c unix_socket_permissions=0700" -w start
export PGOPTIONS='-c client_min_messages=error'
sql() { psql -XqAt -v ON_ERROR_STOP=1 -d "$@"; }
[[ "$(sql postgres -c "select current_setting('listen_addresses')='' and inet_server_addr() is null and current_setting('data_directory')='$PGDATA'")" = t ]]
sql postgres -c 'select version()'
createdb clean
sql clean -f tests/sql/bootstrap.sql
createdb -T clean pilot
# Each migration gets the same transaction boundary as the local fixture runner.
stage=legacy
count=0
for path in supabase/migrations/*.sql; do
  count=$((count + 1))
  case "$path" in
    *_crm_workspace_access.sql) stage=crm ;;
    *_crm_channel_accounts.sql) stage=current ;;
  esac
  printf 'begin;\n\\i %s\ncommit;\n' "$path" >> "$PGHOST/$stage.sql"
done
sql clean -f "$PGHOST/legacy.sql" -f "$PGHOST/crm.sql" -f "$PGHOST/current.sql" > "$PGHOST/clean.log"
echo "PASS clean replay of $count migrations"
sql pilot -f "$PGHOST/legacy.sql" -f tests/phase08/portal.sql > "$PGHOST/legacy.log"
sql pilot -f tests/phase08/snapshot.sql > "$PGHOST/before"
sql pilot -f "$PGHOST/crm.sql" -f tests/phase08/queue.sql > "$PGHOST/crm.log"
sql pilot -f tests/phase08/snapshot.sql > "$PGHOST/after"
diff -u "$PGHOST/before" "$PGHOST/after"
echo 'PASS portal task and memberships preserved'
pg_dump -Fc -f "$PGHOST/pilot.dump" pilot
createdb -T template0 restored
pg_restore --exit-on-error -d restored "$PGHOST/pilot.dump"
for db in pilot restored; do sql "$db" -f tests/phase08/check.sql > "$PGHOST/$db.check"; done
diff -u "$PGHOST/pilot.check" "$PGHOST/restored.check"
echo 'PASS backup and restore'
sql restored -f "$PGHOST/current.sql" > "$PGHOST/current.log"
sql restored -f tests/phase08/check.sql > "$PGHOST/upgraded.check"
diff -u "$PGHOST/restored.check" "$PGHOST/upgraded.check"
echo 'PASS upgrade with CRM data and pending conversion'
# Run on the recovered database. A holds an uncommitted claim until B blocks on it.
sql restored -f tests/phase08/winner.sql > "$PGHOST/winner.log" &
winner=$!
sql restored -f tests/phase08/loser.sql
wait "$winner"
echo 'PASS two concurrent claims, one owner and one event'
if [[ "${1:-}" == --recovery-only ]]; then exit 0; fi
for size in 10000 150000; do
  echo "Seeding $size leads"
  sql restored -v size="$size" -f tests/phase08/seed.sql
  sql restored -v size="$size" -f tests/phase08/benchmark.sql 2>&1 | tee "$PGHOST/$size.log"
done
