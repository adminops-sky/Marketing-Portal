import test from 'node:test'
import assert from 'node:assert/strict'
import { canOpenWorkspaceView, findsBusinesses } from '../workspace/navigation.ts'
import { mergeBusinesses, searchBusinesses } from './business-search.ts'

const seconds = (day: string) => Date.parse(day)/1000
const ad = (page_id: unknown, page_name: string, snapshot: object = {}, start_date: unknown = seconds('2026-12-20T00:00:00Z')) =>
  ({ ad_archive_id:'1', page_id, page_name, start_date, url:'https://evil.example/', snapshot:{ page_categories:['Bakery'], page_like_count:12400, page_is_deleted:false, page_profile_uri:'https://evil.example/',
    body:{ text:'Fresh bread' }, cards:[], ...snapshot } })
const reply = (body: unknown, status = 200) => async () => typeof body === 'string' ? new Response(body,{ status }) : Response.json(body,{ status })
const search = (request: typeof fetch, cursor: string | null = null) => searchBusinesses({ word:'مطاعم', country:'EG', cursor },'invented-key',request)
const found = (searchResults: unknown[], more: object = {}) => search(reply({ success:true, credits_charged:1, searchResults, ...more }))

test('a search sends the word, the country and the key, and returns only what the page shows', async () => {
  let sent: [URL, RequestInit] | undefined
  const answer = await search(async (url, init) => { sent = [url as URL,init!]; return Response.json({ success:true, credits_charged:1, cursor:'next',
    searchResults:[ad('10001','Corner  Bakery'),ad('10002','Second Shop',{ page_categories:[], page_like_count:null, body:null, cards:[{ body:'Two meals' }] }),ad('10001','Corner Bakery',{},seconds('2026-12-04T00:00:00Z'))] }) },'before')
  assert.equal(sent![0].origin+sent![0].pathname,'https://api.scrapecreators.com/v1/facebook/adLibrary/search/ads')
  assert.deepEqual(Object.fromEntries(sent![0].searchParams),{ query:'مطاعم', country:'EG', status:'ACTIVE', cursor:'before' })
  assert.deepEqual(sent![1].headers,{ 'x-api-key':'invented-key' })
  assert.deepEqual(answer,{ state:'complete', credits:1, cursor:'next', businesses:[
    { page:'10001', name:'Corner Bakery', kind:'Bakery', likes:12400, ads:2, since:'2026-12-04T00:00:00.000Z', text:'Fresh bread' },
    { page:'10002', name:'Second Shop', kind:'', likes:null, ads:1, since:'2026-12-20T00:00:00.000Z', text:'Two meals' }] })
})

test('deleted pages, pages of persons and ads without a usable page stay out', async () => {
  const answer = await found([ad('10001','Closed',{ page_is_deleted:true }),ad('10002','A person',{ page_categories:['Restaurant','Digital Creator'] }),ad('10003','Somebody',{ page_categories:['Public figure'] }),
    ad('../me','Not a number'),ad(12345678901234567890,'Too large'),ad('10004',' '),null,'text',{},ad(10005,'Shop',{ page_categories:'broken', page_like_count:-1, body:'{{product.name}}' },'soon')])
  assert.deepEqual(answer.state === 'complete' && answer.businesses,[{ page:'10005', name:'Shop', kind:'', likes:null, ads:1, since:null, text:'' }])
})

test('a long text ends at a word', async () => {
  const answer = await found([ad('10001','Shop',{ body:{ text:'word '.repeat(50) } })])
  assert.equal(answer.state === 'complete' && answer.businesses[0].text,'word '.repeat(19)+'word…')
})

test('more results join a page that came before', () => {
  const one = { page:'10001', name:'Shop', kind:'Cafe', likes:5, ads:2, since:'2026-12-04T00:00:00.000Z', text:'' }, two = { ...one, page:'10002' }
  assert.deepEqual(mergeBusinesses([one],[two,{ ...one, ads:1, since:null, text:'New' }]),[{ ...one, ads:3, text:'New' },two])
})

test('the next page ends when the provider names none, the same one or sends no ads', async () => {
  for (const [ads,cursor] of [[[ad('10001','Shop')],null],[[ad('10001','Shop')],'same'],[[ad('10001','Shop')],'x'.repeat(8001)],[[],'next']] as const) {
    const answer = await search(reply({ success:true, credits_charged:1, searchResults:ads, cursor }),'same')
    assert.equal(answer.state === 'complete' && answer.cursor,null)
  }
})

test('a refusal is free unless it names a price, and an answer nobody understands has no known price', async () => {
  const refused = { success:false, error:'invented' }
  for (const [body,status,state,credits] of [
    [refused,401,'restricted',0],['<html>',403,'restricted',0],[refused,402,'credits_exhausted',0],[refused,429,'paused',0],[{ ...refused, credits_charged:1 },429,'paused',1],
    [{ success:false, errorStatus:402 },200,'credits_exhausted',0],['<html>',502,'failed',null],['<html>',200,'failed',null],[{ success:true, credits_charged:1 },200,'failed',1],[{ ...refused, searchResults:[] },200,'failed',null],
  ] as const) assert.deepEqual(await search(reply(body,status)),{ state, credits },status+' '+JSON.stringify(body))
  assert.deepEqual(await search(async () => { throw new TypeError('no connection') }),{ state:'failed', credits:null })
})

test('only a person who changes Market Intelligence and may add leads finds businesses', () => {
  const role = { scope:'team', permissions:['create','contacts'] }
  assert.ok(findsBusinesses('editor',role))
  assert.ok(findsBusinesses('full',role))
  for (const [level,crm] of [['view',role],['full',null],['full',{ ...role, scope:'none' }],['full',{ ...role, permissions:['create'] }],['full',{ ...role, permissions:['contacts'] }]] as const)
    assert.ok(!findsBusinesses(level,crm))
  assert.ok(!canOpenWorkspaceView('businesses','owner',['listening'],true,['crmLeads']))
  assert.ok(canOpenWorkspaceView('businesses','member',['listening'],false,['businesses']))
})
