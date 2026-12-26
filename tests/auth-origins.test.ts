import assert from 'node:assert/strict'
import test from 'node:test'
import { appOrigin, canonicalAppOrigin } from '../lib/config.ts'
import { authContinuation, afterAuthPath, authPagePath } from '../lib/invite-continuation.ts'

const production = 'https://marketing-portal-brown.vercel.app'
const local = 'http://localhost:3000'

test('auth endpoints accept only the canonical production and local app origins', () => {
  for (const origin of [production, local, 'http://localhost:3226']) assert.equal(appOrigin(origin + '/'), origin)
  for (const invalid of [
    'https://marketing-portal-sky-test.vercel.app', 'https://other.example.test',
    'https://marketing-portal-brown.vercel.app.attacker.example',
    'https://someone@marketing-portal-brown.vercel.app', 'http://127.0.0.1:3000',
    production + '/anything', production + '?next=https://other.example.test',
  ]) assert.equal(appOrigin(invalid), null, invalid)
})

test('hosted auth cannot advertise a localhost or retired deployment URL', () => {
  for (const APP_URL of [local,'http://localhost:3226']) assert.equal(canonicalAppOrigin({ APP_URL, VERCEL_ENV:'production' }), null)
  assert.equal(canonicalAppOrigin({
    APP_URL: 'https://marketing-portal-sky-test.vercel.app', VERCEL_ENV:'preview',
    VERCEL_PROJECT_PRODUCTION_URL:'marketing-portal-brown.vercel.app',
  }), production)
  assert.equal(canonicalAppOrigin({ APP_URL: local, NODE_ENV:'production' }), local)
})

test('post-auth continuation never accepts an external or encoded redirect target', () => {
  for (const candidate of ['//other.example.test', '/\\other.example.test', '%2F%2Fother.example.test', 'https://example.test']) {
    const continuation = authContinuation(candidate, candidate)
    assert.equal(afterAuthPath(continuation), '/')
    assert.equal(authPagePath('/login', continuation, 'confirmation'), '/login?notice=confirmation')
  }
  const invite = '1'.repeat(64)
  assert.equal(afterAuthPath(authContinuation(invite, null)), '/join?invite=' + invite)
})

test('hosted templates retain an explicit localhost redirect and bind invitation codes before appending token hashes',async()=>{
  const {readFile}=await import('node:fs/promises')
  for (const [name,path] of [['signup-confirmation','confirm-email'],['password-recovery','reset-password'],['staff-invite','staff-invitation'],['staff-magic-link','staff-invitation']]) {
    const template=await readFile('supabase/templates/'+name+'.html','utf8')
    assert.ok(template.includes(local+'/auth/'+path),name)
    assert.doesNotMatch(template,/sky-test|\.ConfirmationURL/)
    if(path==='staff-invitation') {
      assert.match(template,/eq \(len \$code\) 64[\s\S]*href="\{\{ .RedirectTo \}\}&amp;token_hash=/)
    }
  }
})
