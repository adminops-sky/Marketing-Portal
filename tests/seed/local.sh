#!/usr/bin/env bash
# Fixture-only provisioning. Commands and dependencies in docs/seed-data.md.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS PGDATA PGDATABASE PGPASSWORD PGPASSFILE
export LC_ALL=C PGUSER=postgres PGPORT=55471 PGDATABASE=postgres
die() { echo "$*" >&2; exit 1; }
run_sql() { psql -XqAt -v ON_ERROR_STOP=1 "$@"; }

case ${1:-} in
  create) [[ $# = 2 ]] || die 'create PROFILE'; profile=$2 ;;
  seed) [[ $# = 3 ]] || die 'seed DIRECTORY PROFILE'; profile=$3 ;;
  cleanup) [[ $# = 2 ]] || die 'cleanup DIRECTORY' ;;
  *) die 'Use create PROFILE, seed DIRECTORY PROFILE or cleanup DIRECTORY' ;;
esac
case ${profile:-} in
  minimal|realistic|stress) ;;
  *) [[ "$1" = cleanup ]] || die 'Expected minimal, realistic or stress' ;;
esac

if [[ "$1" = create ]]; then
  [[ "$(pg_config --version)" = "PostgreSQL 17."* ]] || die 'Use PostgreSQL 17 binaries on PATH'
  root=$(mktemp -d /tmp/portal-seed-XXXXXXXXXX)
  root=$(cd "$root" && pwd -P)
else
  root=$2
fi
[[ "$root" =~ ^(/private)?/tmp/portal-seed-[[:alnum:]]{10}$ && -O "$root" && -d "$root" &&
   ! -L "$root" && "$(cd "$root" && pwd -P)" = "$root" ]] || die 'Expected the original private fixture directory'
export PGHOST="$root/socket"
data="$root/data"

# This handler applies only to a new mktemp directory in the creating process.
discard_failed_setup() {
  if [[ -f "$data/postmaster.pid" ]]; then
    pg_ctl -D "$data" -w -m fast stop >&2 || return 1
  fi
  rm -rf -- "$root"
}

if [[ "$1" = create ]]; then
  trap discard_failed_setup EXIT
  mkdir "$PGHOST"
  initdb -D "$data" -A trust -U "$PGUSER" --encoding=UTF8 --locale=C --no-sync >&2
  pg_ctl -D "$data" -w -l "$root/postgres.log" -o "-k $PGHOST -p $PGPORT -c listen_addresses='' -c wal_level=logical -c dynamic_shared_memory_type=mmap" start >&2
  run_sql -c 'select system_identifier from pg_control_system()' > "$root/cluster.id"
fi

[[ -O "$root/cluster.id" && ! -L "$root/cluster.id" && -O "$data" && ! -L "$data" &&
   -O "$PGHOST" && ! -L "$PGHOST" && -S "$PGHOST/.s.PGSQL.$PGPORT" ]] || die 'Missing fixture files'
cluster_id=$(cat "$root/cluster.id")
[[ "$cluster_id" =~ ^[0-9]+$ ]] || die 'Missing cluster ID'
[[ "$(run_sql -c "select system_identifier::text='$cluster_id' and current_setting('data_directory')='$data'
  and current_setting('listen_addresses')='' and inet_server_addr() is null from pg_control_system()")" = t ]] ||
  die 'Unexpected server identity, socket or data directory'

if [[ "$1" = create ]]; then
  createdb -T template0 baseline
  run_sql -d baseline -1 -f tests/sql/bootstrap.sql >&2
  for file in supabase/migrations/*.sql; do
    run_sql -d baseline -1 -f "$file" >&2
  done
  run_sql -c 'alter role authenticator login; grant anon,authenticated to authenticator' >&2
fi

check_manifest() {
  [[ "$(run_sql -d "$1" -c "select count(*)=1 and bool_and(root=current_setting('data_directory')
    and profile='$2' and cluster_id='$cluster_id') from demo.manifest")" = t ]] || die 'Wrong profile or missing manifest'
}

if [[ "$1" = cleanup ]]; then
  # Check every database before stopping the private postmaster.
  databases=$(run_sql -c 'select datname from pg_database order by datname')
  while IFS= read -r name; do
    case "$name" in
      postgres|template0|template1|baseline) ;;
      portal_demo_minimal|portal_demo_realistic|portal_demo_stress)
        check_manifest "$name" "${name#portal_demo_}" ;;
      *) die 'Unexpected database. Refusing to remove this directory.' ;;
    esac
  done <<< "$databases"
  pg_ctl -D "$data" -w -m fast stop >&2
  rm -rf -- "$root"
  exit 0
fi

db="portal_demo_$profile"
if [[ "$(run_sql -c "select exists(select from pg_database where datname='$db')")" = f ]]; then
  createdb -T baseline "$db"
  run_sql -d "$db" -1 -c "create schema demo;
    create table demo.manifest as select '$profile'::text profile,current_setting('data_directory') root,
      null::timestamptz seeded_at,system_identifier::text cluster_id from pg_control_system()" >&2
fi
check_manifest "$db" "$profile"
run_sql -d "$db" -v profile="$profile" -f tests/seed/seed.sql >&2
run_sql -d "$db" -v profile="$profile" -f tests/seed/validate.sql >&2
PGDATABASE="$db" node tests/seed/assets.mjs >&2
if [[ ! -e "$root/$profile.env" ]]; then
  password=$(openssl rand -hex 32)
  printf '%s\n' 'unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS PGDATA PGPASSWORD PGPASSFILE' \
    "export PGHOST=$PGHOST PGPORT=$PGPORT PGUSER=postgres PGDATABASE=$db" \
    "export DEMO_PASSWORD=$password" > "$root/$profile.env"
fi
trap - EXIT
echo "$root"
