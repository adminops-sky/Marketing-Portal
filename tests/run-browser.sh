#!/usr/bin/env bash
# Run in a clean checkout. Never inherit provider credentials from a developer's .env.
set -euo pipefail
for file in .env .env.local .env.production .env.production.local; do
  if [[ -f "$file" ]]; then
    echo "Use a disposable checkout without $file for fixture tests." >&2
    exit 1
  fi
done
export NEXT_TELEMETRY_DISABLED=1 APP_URL=http://localhost:3000
export PORTAL_FIXTURE_PORT=54328 PORTAL_TEST_URL=http://localhost:3216
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:$PORTAL_FIXTURE_PORT
export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=local-publishable-key
export PORTAL_FIXTURE_SERVICE_KEY="$(node -p 'crypto.randomUUID()')"
export SUPABASE_SERVICE_ROLE_KEY="$PORTAL_FIXTURE_SERVICE_KEY"
export PORTAL_TEST_CRON_SECRET="$(node -p 'crypto.randomUUID()')"
export PORTAL_DELIVERY_CRON_SECRET="$PORTAL_TEST_CRON_SECRET"
export PORTAL_WEB_PUSH_PRIVATE_KEY="$(node -p "const key=require('node:crypto').createECDH('prime256v1'); key.generateKeys(); Buffer.from(key.getPrivateKey('hex').padStart(64,'0'),'hex').toString('base64url')")"
export PORTAL_WEB_PUSH_CONTACT_EMAIL=fixture@example.test
unset CRM_META_CREDENTIAL_KEY CRM_META_CONVERSIONS_ENABLED
unset TIKTOK_CLIENT_KEY TIKTOK_CLIENT_SECRET CRM_SOCIAL_CONNECTIONS CRM_META_VERIFY_TOKEN CRM_META_APP_SECRET CRM_IMPORT_CONNECTIONS
export META_GRAPH_VERSION=''
export META_SNAPSHOT_CRON_SECRET="$(node -p 'crypto.randomUUID()')"
unset GOOGLE_SYNC_CRON_SECRET RESEND_API_KEY PORTAL_NOTIFICATION_FROM_EMAIL
unset GOOGLE_OAUTH_CLIENT_ID GOOGLE_OAUTH_CLIENT_SECRET GOOGLE_CREDENTIAL_KEY META_APP_ID META_APP_SECRET
# The fixture server also holds the uploaded files.
export CLOUDINARY_CLOUD_NAME=local CLOUDINARY_API_KEY=local CLOUDINARY_API_SECRET=local
export CLOUDINARY_URL="cloudinary://local:local@local?upload_prefix=$NEXT_PUBLIC_SUPABASE_URL"
npm run build
node tests/browser/supabase-fixture.mjs &
fixture=$!
# The two data providers answer from providers.mjs, so no request leaves this computer.
NODE_OPTIONS="--import=$(node -p "require('node:url').pathToFileURL('tests/local/providers.mjs').href")" node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3216 &
portal=$!
trap 'kill "$portal" "$fixture" 2>/dev/null || true' EXIT
for attempt in {1..60}; do
  kill -0 "$fixture" "$portal"
  if curl -fsS "$NEXT_PUBLIC_SUPABASE_URL/fixture-health" >/dev/null 2>&1 &&
     curl -fsS "$PORTAL_TEST_URL/login" >/dev/null 2>&1; then
    kill -0 "$fixture" "$portal"
    npm run test:contracts
    npm run test:browser
    exit 0
  fi
  sleep 1
done
echo 'Local test servers failed to become ready' >&2
exit 1
