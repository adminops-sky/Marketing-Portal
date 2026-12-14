import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { canonicalAppOrigin } from '../lib/config.ts'
import {
  decryptGoogleCredential, encryptGoogleCredential, getGoogleConfig, googleConsentUrl,
  googleOAuthSetup, openGoogleState, refreshGoogleAccess, sealGoogleState,
} from '../modules/google/oauth.ts'
import { fetchGoogleDay, fetchGoogleTagSnapshot, googleGaPeriod, googleResourceId, verifyGoogleResource } from '../modules/google/providers.ts'

const config = getGoogleConfig({
  NODE_ENV:'test',
  APP_URL:'http://localhost:3000',GOOGLE_OAUTH_CLIENT_ID:'fixture-app',GOOGLE_OAUTH_CLIENT_SECRET:'fixture-secret',
  GOOGLE_CREDENTIAL_KEY:randomBytes(32).toString('base64url'),
})!
const identity = {
  workspace:'10000000-0000-4000-8000-000000000001',user:'20000000-0000-4000-8000-000000000001',
  session:'30000000-0000-4000-8000-000000000001',client:'40000000-0000-4000-8000-000000000001',source:'ga4' as const,
}
const connection = {config,token:'access-token'}
const date = '2026-11-25'

test('hosted auth and Google OAuth use the production origin for Vercel aliases', () => {
  const preview = {
    NODE_ENV:'test' as const, VERCEL_ENV:'preview', APP_URL:'https://marketing-portal-sky-test.vercel.app', VERCEL_PROJECT_PRODUCTION_URL:'marketing-portal-brown.vercel.app',
  }
  assert.equal(canonicalAppOrigin(preview),'https://marketing-portal-brown.vercel.app')
  assert.equal(canonicalAppOrigin({...preview,VERCEL_PROJECT_PRODUCTION_URL:undefined}),null)
  assert.equal(canonicalAppOrigin({...preview,APP_URL:'https://portal.example.test',VERCEL_PROJECT_PRODUCTION_URL:undefined}),null)
  assert.equal(canonicalAppOrigin({NODE_ENV:'test',APP_URL:'http://localhost:3000'}),'http://localhost:3000')
  assert.deepEqual(googleOAuthSetup(preview),{
    callbackUrl:'https://marketing-portal-brown.vercel.app/api/auth/google/callback',
    missing:['GOOGLE_OAUTH_CLIENT_ID','GOOGLE_OAUTH_CLIENT_SECRET','GOOGLE_CREDENTIAL_KEY'],
  })
})

test('OAuth validates expiry and tampering, and encrypts refresh tokens for the selected workspace and source', () => {
  const started = 1_000
  const state = sealGoogleState(config,identity,started)
  const opened = openGoogleState(config,state.cookie,state.nonce,started)
  assert.equal(opened?.session,identity.session)
  assert.equal(opened?.client,identity.client)
  assert.equal(openGoogleState(config,state.cookie,state.nonce,started+600_000),null)
  assert.equal(openGoogleState(config,state.cookie+'x',state.nonce,started),null)
  assert.equal(openGoogleState(config,state.cookie,randomBytes(32).toString('base64url'),started),null)
  const consent = googleConsentUrl(config,'ga4',state)
  assert.equal(consent.searchParams.get('code_challenge_method'),'S256')
  assert.equal(consent.searchParams.get('state'),state.nonce)
  assert.equal(googleConsentUrl(config,'tag_manager',state).searchParams.get('scope'),
    'https://www.googleapis.com/auth/tagmanager.readonly')
  const ciphertext = encryptGoogleCredential(config,identity.workspace,'ga4','private-refresh')
  assert(!ciphertext.includes('private-refresh'))
  assert.equal(decryptGoogleCredential(config,identity.workspace,'ga4',ciphertext),'private-refresh')
  assert.throws(()=>decryptGoogleCredential(config,identity.workspace,'ads',ciphertext),{code:'unavailable'})
})

test('an expired grant becomes a recoverable permission state', async (context) => {
  context.mock.method(globalThis,'fetch',async ()=>Response.json({error:'invalid_grant'},{status:400}))
  await assert.rejects(refreshGoogleAccess(config,'ga4','revoked-refresh'),{code:'authExpired'})
})

test('Ads keeps total and two breakdowns separate and follows the campaign page cursor', async (context) => {
  const calls:string[] = []
  context.mock.method(globalThis,'fetch',async(_url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body))
    assert.equal(new Headers(init.headers).get('login-customer-id'),'2222222222')
    calls.push(body.query + (body.pageToken ?? ''))
    const metrics={costMicros:'8000000',impressions:'30',clicks:'11',conversions:2}
    if (body.query.includes('FROM customer ')) return Response.json({results:[{metrics}]})
    if (body.query.includes('FROM campaign ')) return body.pageToken
      ? Response.json({results:[{campaign:{id:'2',name:'Retention'},metrics}]})
      : Response.json({results:[{campaign:{id:'1',name:'Acquisition'},metrics}],nextPageToken:'page-2'})
    return Response.json({results:[{campaign:{id:'1',name:'Acquisition'},adGroup:{id:'3',name:'Launch'},metrics}]})
  })
  const result=await fetchGoogleDay(connection,'ads',{id:'1111111111',name:'Ads',managerId:'2222222222',timezone:'UTC',currency:'USD'},date)
  assert.equal(result.rows[0].metrics.spend,8)
  assert.deepEqual(result.rows.map(row=>row.grain),['total','campaign','campaign','ad_group'])
  assert(calls.some(call=>call.endsWith('page-2')))
  assert.equal(result.detailLimited,false)
})

test('GA4 requests a distinct-user total for the entire period', async (context) => {
  context.mock.method(globalThis,'fetch',async(_url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body))
    assert.deepEqual(body.dateRanges,[{startDate:'2026-11-01',endDate:date}])
    assert.deepEqual(body.dimensions,[])
    return Response.json({rows:[{metricValues:['17','24','18','3'].map(value=>({value}))}],rowCount:1})
  })
  assert.equal((await googleGaPeriod(connection,'123',{from:'2026-11-01',to:date})).metrics.users,17)
})

test('Search Console requests site totals separately from query rows', async (context) => {
  context.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    if (url.endsWith('/sites')) return Response.json({siteEntry:[{siteUrl:'sc-domain:example.com',permissionLevel:'siteOwner'}]})
    const body=JSON.parse(String(init.body))
    if (body.aggregationType==='byProperty') return Response.json({rows:[{clicks:32,impressions:140,position:4}]})
    assert.deepEqual(body.dimensions,['query','page','device','country'])
    return Response.json({rows:[{keys:['launch','https://example.com/','MOBILE','egy'],clicks:22,impressions:120,position:3}]})
  })
  const resource=await verifyGoogleResource(connection,'search_console','sc-domain:example.com',null)
  const report=await fetchGoogleDay(connection,'search_console',resource,date)
  assert.equal(resource.timezone,'America/Los_Angeles')
  assert.equal(report.rows[0].metrics.clicks,32)
  assert.equal(report.rows[1].metrics.clicks,22)
})

test('Tag Manager stores live configuration separately from the latest saved version', async (context) => {
  context.mock.method(globalThis,'fetch',async(url:string)=>{
    if (url.endsWith('/version_headers:latest')) return Response.json({containerVersionId:'9'})
    return Response.json({
      containerVersionId:url.endsWith('/versions:live')?'8':'9',
      tag:[{tagId:'2',name:'Checkout event',type:'gaawe',fingerprint:'12345'}],
    })
  })
  const report=await fetchGoogleTagSnapshot(connection,'accounts/4/containers/9')
  assert.equal(report.live?.id,'8')
  assert.equal(report.latestSaved?.id,'9')
  assert.equal(report.live?.items[0].kind,'tag')
})

test('manual resource input accepts Google’s public GTM IDs and copies of the console URL', () => {
  assert.equal(googleResourceId('tag_manager', ' gtm-abcdefg '), 'GTM-ABCDEFG')
  assert.equal(googleResourceId('tag_manager', 'https://tagmanager.google.com/#/container/accounts/123/containers/456/workspaces/7/tags'),
    'accounts/123/containers/456')
  assert.equal(googleResourceId('tag_manager', 'https://tagmanager.google.com/#/container/accounts/123/containers/456'),
    'accounts/123/containers/456')
  assert.throws(() => googleResourceId('tag_manager', 'https://tagmanager.google.com.example/#/container/accounts/123/containers/456'), { code: 'invalid' })
  assert.throws(() => googleResourceId('tag_manager', 'blob:https://tagmanager.google.com/#/container/accounts/123/containers/456'), { code: 'invalid' })
  assert.throws(() => googleResourceId('tag_manager', 'https://tagmanager.google.com/#/container/accounts/123/containers/456extra'), { code: 'invalid' })
  assert.throws(() => googleResourceId('tag_manager', 'G-ABCDEFG'), { code: 'invalid' })
})

test('manual resource input keeps Google formats distinct', () => {
  assert.equal(googleResourceId('ads', '123-456-7890'), '1234567890')
  assert.throws(() => googleResourceId('ads', '1234-567890'), { code: 'invalid' })
  assert.equal(googleResourceId('ga4', 'properties/123456'), '123456')
  assert.throws(() => googleResourceId('ga4', 'G-ABCDEFG'), { code: 'invalid' })
  assert.equal(googleResourceId('search_console', 'https://example.com/prefix/'), 'https://example.com/prefix/')
  assert.equal(googleResourceId('search_console', 'sc-domain:EXAMPLE.COM'), 'sc-domain:example.com')
  assert.throws(() => googleResourceId('search_console', 'https:example.com'), { code: 'invalid' })
})

test('a public GTM ID resolves to the API container path using the read-only grant', async (context) => {
  context.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://tagmanager.googleapis.com/tagmanager/v2/accounts/containers:lookup?tagId=GTM-ABCDEFG')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer access-token')
    assert.equal(init.method, 'GET')
    return Response.json({ path: 'accounts/123/containers/456', name: 'Client website', publicId: 'GTM-ABCDEFG' })
  })

  const resource = await verifyGoogleResource(connection, 'tag_manager', 'GTM-ABCDEFG', null)
  assert.equal(resource.id, 'accounts/123/containers/456')
  assert.equal(resource.name, 'Client website')
})

test('GTM reports a provider permission failure for an inaccessible public ID', async (context) => {
  context.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 403 }))
  await assert.rejects(verifyGoogleResource(connection, 'tag_manager', 'GTM-ABCDEFG', null), { code: 'permission' })
})

test('GTM leaves longer rate limits to the sync scheduler', async (context) => {
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => new Response(null, {
    status: 429, headers: { 'Retry-After': '60' },
  }))
  await assert.rejects(verifyGoogleResource(connection, 'tag_manager', 'GTM-ABCDEFG', null), {
    code: 'rate', retryAfter: 60,
  })
  assert.equal(fetchMock.mock.callCount(), 1)
})

test('GTM retries one transient timeout and stops when the worker deadline has expired', async (context) => {
  const deadline = new AbortController()
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => {
    if (fetchMock.mock.callCount() === 1) deadline.abort()
    throw new DOMException('Fixture deadline', 'TimeoutError')
  })
  await assert.rejects(verifyGoogleResource({ ...connection, signal: deadline.signal },
    'tag_manager', 'GTM-ABCDEFG', null), { code: 'unavailable' })
  assert.equal(fetchMock.mock.callCount(), 2)
})

test('a staged GTM public ID uses the verified API path for all snapshot requests', async (context) => {
  const base = 'https://tagmanager.googleapis.com/tagmanager/v2/'
  const path = 'accounts/123/containers/456'
  const requests: string[] = []
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(url)
    if (url === base + 'accounts/containers:lookup?tagId=GTM-ABCDEFG') {
      return Response.json({ path, name: 'Client website' })
    }
    if (url === base + path + '/versions:live') return Response.json({ containerVersionId: '9' })
    if (url === base + path + '/version_headers:latest') return Response.json({ containerVersionId: '9' })
    throw new Error('Unexpected endpoint ' + url)
  })
  assert.equal((await fetchGoogleTagSnapshot(connection, 'GTM-ABCDEFG')).live?.id, '9')
  assert.equal(requests.length, 3)
})

test('Ads authorization distinguishes cloud entitlement, customer access, expired auth and scope with no retries', async context => {
  const replies:{status:number;reason:string}[] = [
    {status:403,reason:'CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION'},
    {status:403,reason:'ACTION_NOT_PERMITTED'},
    {status:403,reason:'USER_PERMISSION_DENIED'},
    {status:401,reason:'UNAUTHENTICATED'},
    {status:403,reason:'ACCESS_TOKEN_SCOPE_INSUFFICIENT'},
    {status:403,reason:'UNKNOWN_PERMISSION_STATE'},
  ]
  let requests=0
  context.mock.method(globalThis,'fetch',async()=>{
    const current=replies.shift()
    assert.ok(current)
    requests++
    return Response.json({error:{details:[{errors:[{errorCode:{authorizationError:current.reason}}]}]}},{status:current.status})
  })
  const check = (adsVersion:string,code:string) => assert.rejects(
    verifyGoogleResource({config:{...config,adsVersion},token:'local-fixture-token'},'ads','1111111111',null),{code},
  )
  await check('v26','adsProduction')
  await check('v24','adsProduction')
  await check('v26','adsCustomer')
  await check('v26','authExpired')
  await check('v26','scope')
  await check('v26','permission')
  assert.equal(requests,6)
})
