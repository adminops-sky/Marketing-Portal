#!/usr/bin/env bash
# Requires two private, disposable databases. See docs/refactor/native-followup.md.
set -euo pipefail
cd "$(dirname "$0")/.."
unset PGSERVICE PGHOSTADDR PGOPTIONS
[[ "${PGHOST:-}" = /* && "$PGHOST" != *,* && "${PGPORT:-}" =~ ^[0-9]+$ ]] || {
  echo 'Specify a single private PGHOST socket directory and PGPORT' >&2
  exit 1
}
run_sql() {
  psql -XqAt -v ON_ERROR_STOP=1 -d "$@"
}
verify=${1:-native_verify}
[[ "$verify" =~ ^native_verify[0-9]*$ ]]
for db in "$verify" native_standalone; do
  [[ "$(run_sql "$db" -c "select current_database()='$db' and current_setting('listen_addresses')='' and inet_server_addr() is null")" = t ]] || {
    echo "Refusing non-fixture database $db" >&2
    exit 1
  }
done
[[ "$(run_sql "$verify" -c 'select not exists (select from auth.users) and not exists (select from public.workspaces)')" = t ]]
[[ "$(run_sql native_standalone -c "select to_regnamespace('auth') is null and to_regnamespace('private') is null")" = t ]]

for file in *.sql; do
  case "$file" in
    google-report-scope.sql|management-advisor-scope.sql|notification-topics-scope.sql|platform-user-log-visibility.sql)
      # Roles are cluster-wide. These otherwise standalone fixtures each roll back.
      sed -E '/^create role (anon|authenticated|service_role);$/d' "$file" | run_sql native_standalone >/dev/null ;;
    *) run_sql "$verify" -f "$file" >/dev/null ;;
  esac
  echo "PASS $file"
done
