#!/usr/bin/env bash
# Source the private fixture profile first. Never build against hosted credentials.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
unset PGSERVICE PGSERVICEFILE PGHOSTADDR PGOPTIONS PGDATA PGPASSWORD PGPASSFILE
[[ "${PGHOST:-}" =~ ^(/private)?/tmp/portal-seed-[[:alnum:]]{10}/socket$ &&
   "${PGDATABASE:-}" =~ ^portal_demo_(minimal|realistic|stress)$ &&
   "${PGUSER:-}" = postgres && "${PGPORT:-}" = 55471 && -n "${DEMO_PASSWORD:-}" ]] ||
   { echo 'Source the local seed profile first.' >&2; exit 1; }
profile=${PGDATABASE#portal_demo_}
root=${PGHOST%/socket}
[[ -O "$root" && ! -L "$root" && -O "$PGHOST" && ! -L "$PGHOST" &&
   "$(psql -XqAt -v ON_ERROR_STOP=1 -c "select count(*)=1 from demo.manifest
    where seeded_at is not null and root=current_setting('data_directory') and root='$root/data'
      and cluster_id=(select system_identifier::text from pg_control_system()) and profile='$profile'
      and current_setting('listen_addresses')='' and inet_server_addr() is null")" = t ]] ||
   { echo 'Unrecognized fixture manifest.' >&2; exit 1; }
mode=${1:-serve}
case "$mode" in
  groups|roles|exports|controls) [[ "$profile" = realistic ]] ;;
  stress) [[ "$profile" = stress ]] ;;
  serve|matrix|rtl|dashboard|probe|perf|compat|people|connections) ;;
  *) echo 'Unknown test mode' >&2; exit 1 ;;
esac
for port in 3216 54328 55472; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    echo "Local port $port is in use." >&2
    exit 1
  fi
done
# Only the private, interactive preview can use a separate operator password.
# Pass a path to the gateway so no application settings enter the build.
operator_env=
if [[ "$mode" = serve && "$profile" = realistic && -f .env ]]; then
  operator_env="$PWD/.env"
fi
app= gateway= clone=
cleanup_preview() {
  if [[ -n "${app:-}" ]]; then kill "$app" 2>/dev/null || true; fi
  if [[ -n "${gateway:-}" ]]; then
    kill "$gateway" 2>/dev/null || true
    wait "$gateway" 2>/dev/null || true
  fi
  cd /
  rm -rf -- "$build"
  if [[ "${clone:-}" = created ]]; then dropdb baseline_realistic; fi
}
# Next reads .env even when launched with an empty environment. Build only
# from application sources so the normal dev server and its .next stay intact.
build=$(mktemp -d /tmp/portal-preview-XXXXXXXXXX)
trap cleanup_preview EXIT
mkdir "$build/tests"
cp -R app components hooks lib modules public package.json package-lock.json tsconfig.json next.config.ts postcss.config.mjs proxy.ts "$build/"
cp -R tests/seed "$build/tests/"
ln -s "$PWD/node_modules" "$build/node_modules"
cd "$build"
portal=(env -i PATH="$PATH" HOME="$HOME" NEXT_TELEMETRY_DISABLED=1 APP_URL=http://localhost:3000
  NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54328 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=local-publishable-key)
"${portal[@]}" npm run build
if [[ "$mode" = groups || "$mode" = roles ]]; then
  createdb -T portal_demo_realistic baseline_realistic
  clone=created
  export PGDATABASE=baseline_realistic
  DEMO_PASSWORD=$(openssl rand -hex 32)
fi
node tests/seed/gateway.mjs "$operator_env" &
gateway=$!
"${portal[@]}" node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3216 &
app=$!
for attempt in {1..60}; do
  kill -0 "$app" "$gateway"
  if curl -fsS http://127.0.0.1:3216/login >/dev/null 2>&1 &&
     curl -sS http://127.0.0.1:55472/ >/dev/null 2>&1; then
    if [[ "$mode" = serve ]]; then
      echo "Open http://localhost:3216/login with the $profile demo accounts."
      while kill -0 "$app" "$gateway"; do sleep 5; done
      exit 1
    fi
    node tests/seed/browser.mjs "$root/screens/$mode" "$mode"
    exit 0
  fi
  sleep 1
done
echo 'Preview did not start.' >&2
exit 1
