import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { canonicalAppOrigin } from '../lib/config.ts'
import {
  decryptGoogleCredential, encryptGoogleCredential, getGoogleConfig, googleConsentUrl,
  googleOAuthSetup, openGoogleState, refreshGoogleAccess, sealGoogleState,
} from '../modules/google/oauth.ts'
import { fetchGoogleDay, googleGaPeriod, googleGaPeriodDetails, googleResourceId, verifyGoogleResource } from '../modules/google/providers.ts'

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
  assert.equal(consent.searchParams.get('scope'),'https://www.googleapis.com/auth/analytics.readonly')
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
    if (body.query.includes('FROM search_term_view ')) return Response.json({results:[{
      searchTermView:{searchTerm:'launch'},campaign:{id:'1',name:'Acquisition'},adGroup:{id:'3',name:'Launch'},metrics}]})
    if (body.query.includes('segments.device')) return Response.json({results:[{segments:{device:'MOBILE'},metrics}]})
    if (body.query.includes('FROM customer ')) return Response.json({results:[{metrics}]})
    if (body.query.includes('FROM campaign ')) return body.pageToken
      ? Response.json({results:[{campaign:{id:'2',name:'Retention'},metrics}]})
      : Response.json({results:[{campaign:{id:'1',name:'Acquisition'},metrics}],nextPageToken:'page-2'})
    return Response.json({results:[{campaign:{id:'1',name:'Acquisition'},adGroup:{id:'3',name:'Launch'},metrics}]})
  })
  const result=await fetchGoogleDay(connection,'ads',{id:'1111111111',name:'Ads',managerId:'2222222222',timezone:'UTC',currency:'USD'},date)
  assert.equal(result.rows[0].metrics.spend,8)
  assert.deepEqual(result.rows.map(row=>row.grain),['total','campaign','campaign','ad_group','detail','detail'])
  assert(calls.some(call=>call.endsWith('page-2')))
  assert.equal(result.detailLimited,false)
})

test('GA4 requests a distinct-user total for the entire period', async (context) => {
  context.mock.method(globalThis,'fetch',async(_url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body))
    assert.deepEqual(body.dateRanges,[{startDate:'2026-11-01',endDate:date}])
    assert.deepEqual(body.dimensions,[])
    return Response.json({rows:[{metricValues:['17','24','18','3','14','8','450','0.25','0'].map(value=>({value}))}],rowCount:1})
  })
  const report = await googleGaPeriod(connection,'123',{from:'2026-11-01',to:date})
  assert.equal(report.metrics.users,17)
  assert.equal(report.metrics.activeUsers,14)
  assert.equal(report.metrics.keySessions,6)
  assert.equal(report.metrics.engagementSeconds,450)
})

test('optional incompatible GA4 breakdowns do not block resource setup or compatible data',async context=>{
  context.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    if (url.includes('analyticsadmin.')) return Response.json({
      name:'properties/123',displayName:'Property',timeZone:'UTC',currencyCode:'EGP',
    })
    const {dimensions}=JSON.parse(String(init.body))
    if (dimensions.some(({name}:{name:string})=>name==='landingPage')) return Response.json({}, {status:400})
    if (url.endsWith(':checkCompatibility')) return Response.json({})
    return Response.json({rows:[{
      dimensionValues:dimensions.map(({name}:{name:string})=>({value:name})),
      metricValues:['17','24','18','3','14','8','450','0.25','0'].map(value=>({value})),
    }],rowCount:1})
  })
  const resource=await verifyGoogleResource(connection,'ga4','123',null)
  const day=await fetchGoogleDay(connection,'ga4',resource,date)
  const details=await googleGaPeriodDetails(connection,resource.id,{from:date,to:date})
  assert.equal(day.rows[0].metrics.users,17)
  assert.deepEqual(day.rows.slice(1).map(row=>row.dimensions[0].key),['channel','device'])
  assert.deepEqual(details.rows.map(row=>row.dimensions[0].key),['channel','device'])
  assert.equal(day.detailLimited,true)
  assert.equal(details.limited,true)
})

test('GA4 optional breakdowns still report permission loss instead of treating it as missing detail',async context=>{
  context.mock.method(globalThis,'fetch',async(_url:string,init:RequestInit)=>{
    const {dimensions}=JSON.parse(String(init.body))
    return dimensions.some(({name}:{name:string})=>name==='landingPage')
      ? Response.json({}, {status:403})
      : Response.json({rows:[],rowCount:0})
  })
  await assert.rejects(googleGaPeriodDetails(connection,'123',{from:date,to:date}),{code:'permission'})
})

test('Search Console requests site totals separately from query rows', async (context) => {
  context.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    if (url.endsWith('/sites')) return Response.json({siteEntry:[{siteUrl:'sc-domain:example.com',permissionLevel:'siteOwner'}]})
    const body=JSON.parse(String(init.body))
    assert.equal(body.type,'web')
    assert.equal(body.dataState,'final')
    if (!body.dimensions.length) return Response.json({rows:[{clicks:32,impressions:140,position:4}]})
    const values = {query:'launch',page:'https://example.com/',device:'MOBILE',country:'egy'}
    const field:keyof typeof values = body.dimensions[0]
    assert.equal(body.aggregationType,field==='page'?'byPage':'byProperty')
    return Response.json({rows:[{keys:[values[field]],clicks:22,impressions:120,position:3}]})
  })
  const resource=await verifyGoogleResource(connection,'search_console','sc-domain:example.com',null)
  const report=await fetchGoogleDay(connection,'search_console',resource,date)
  assert.equal(resource.timezone,'America/Los_Angeles')
  assert.equal(report.rows[0].metrics.clicks,32)
  assert.equal(report.rows[1].metrics.clicks,22)
  assert.deepEqual(report.rows.slice(1).map(row=>row.dimensions[0].key),['query','page','device','country'])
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

test('GA4 reports a provider permission failure for an inaccessible public ID', async (context) => {
  context.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 403 }))
  await assert.rejects(verifyGoogleResource(connection, 'ga4', '123', null), { code: 'permission' })
})

test('GA4 leaves longer rate limits to the sync scheduler', async (context) => {
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => new Response(null, {
    status: 429, headers: { 'Retry-After': '60' },
  }))
  await assert.rejects(verifyGoogleResource(connection, 'ga4', '123', null), {
    code: 'rate', retryAfter: 60,
  })
  assert.equal(fetchMock.mock.callCount(), 1)
})

test('GA4 retries one transient timeout and stops when the worker deadline has expired', async (context) => {
  const deadline = new AbortController()
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => {
    if (fetchMock.mock.callCount() === 1) deadline.abort()
    throw new DOMException('Fixture deadline', 'TimeoutError')
  })
  await assert.rejects(verifyGoogleResource({ ...connection, signal: deadline.signal },
    'ga4', '123', null), { code: 'unavailable' })
  assert.equal(fetchMock.mock.callCount(), 2)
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

test('Ads production denial does not block independent GA4 and Search Console sync', async context => {
  let compatibilityChecks = 0
  context.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    if (url.startsWith('https://googleads.')) {
      return Response.json({error:{details:[{reason:'CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION'}]}},
        {status:403,headers:{'request-id':'request_75'}})
    }
    if (url.endsWith('/sites')) return Response.json({siteEntry:[{siteUrl:'sc-domain:example.org',permissionLevel:'siteFullUser'}]})
    if (url.endsWith('searchAnalytics/query')) return Response.json({})
    if (url.endsWith('properties/123')) return Response.json({name:'properties/123',displayName:'Fixture',timeZone:'Africa/Cairo',currencyCode:'EGP'})
    const {metrics,dimensions} = JSON.parse(String(init.body))
    if (url.endsWith(':checkCompatibility')) {
      compatibilityChecks++
      return Response.json({})
    }
    assert.equal(metrics.length,9)
    assert(metrics.some((metric:{name:string})=>metric.name==='sessionKeyEventRate'))
    if (dimensions.length) return Response.json({rows:[],rowCount:0})
    return Response.json({rowCount:1,rows:[{metricValues:['8','24','8','3','7','2','133','0.125','0'].map(value=>({value}))}]})
  })
  const [ads,analytics,search] = await Promise.allSettled([
    verifyGoogleResource(connection,'ads','2222222222',null),
    verifyGoogleResource(connection,'ga4','123',null).then(resource=>fetchGoogleDay(connection,'ga4',resource,date)),
    verifyGoogleResource(connection,'search_console','sc-domain:example.org',null)
      .then(resource=>fetchGoogleDay(connection,'search_console',resource,date)),
  ])
  assert.equal(ads.status,'rejected')
  assert.equal(ads.reason.code,'adsProduction')
  assert.equal(ads.reason.requestId,'request_75')
  assert.equal(compatibilityChecks,1)
  assert.equal(analytics.status,'fulfilled')
  assert.equal(search.status,'fulfilled')
  assert.equal(analytics.value.rows[0].metrics.sessions,24)
  assert.equal(search.value.rows[0].metrics.impressions,0)
})

test('wrong IDs, insufficient scopes and incompatible metrics fail closed', async context=>{
  const request = context.mock.method(globalThis,'fetch',async()=>Response.json({}))
  request.mock.mockImplementation(async()=>Response.json({name:'properties/456',displayName:'Other',timeZone:'UTC',currencyCode:'USD'}))
  await assert.rejects(verifyGoogleResource(connection,'ga4','123',null),{code:'resourceMissing'})
  request.mock.mockImplementation(async()=>Response.json({siteEntry:[{siteUrl:'sc-domain:example.org',permissionLevel:'siteUnverifiedUser'}]}))
  await assert.rejects(verifyGoogleResource(connection,'search_console','sc-domain:example.org',null),{code:'resourceMissing'})
  request.mock.mockImplementation(async()=>Response.json({access_token:'fixture',scope:'https://www.googleapis.com/auth/adwords'}))
  await assert.rejects(refreshGoogleAccess(config,'ga4','fixture'),{code:'scope'})
  request.mock.mockImplementation(async()=>Response.json({error:{status:'INVALID_ARGUMENT'}},{status:400}))
  await assert.rejects(googleGaPeriod(connection,'123',{from:date,to:date}),{code:'incompatible'})
})
