import assert from 'node:assert/strict'
import { test } from 'node:test'
import { largeWorkspace, password, platformEmail, userId, workspace } from './supabase-fixture.mjs'

const origin=new URL(process.env.PORTAL_TEST_URL ?? 'http://localhost:3216')
assert.equal(origin.hostname,'localhost','Use a loopback test server.')
const fixture='http://127.0.0.1:'+(process.env.PORTAL_FIXTURE_PORT ?? 54328)
const { chromium }=await import('playwright')
const large='/w/'+largeWorkspace

/** Signs in and counts what the page asks for. `realtime` answers the Realtime connection, so the page counts as connected. */
async function open(t,{width=1280,clock=false,realtime=false}={}) {
  const browser=await chromium.launch({channel:'chromium'})
  t.after(()=>browser.close())
  const page=await browser.newPage({baseURL:origin.href,viewport:{width,height:800},reducedMotion:'reduce'})
  page.setDefaultTimeout(8000)
  const joins=[]
  await page.routeWebSocket('**/realtime/v1/websocket*',socket=>{
    if (realtime) socket.onMessage(raw=>{
      const [join,ref,topic,event,payload]=JSON.parse(String(raw))
      const changes=(payload?.config?.postgres_changes ?? []).map((change,index)=>({...change,id:index+1}))
      socket.send(JSON.stringify([join,ref,topic,'phx_reply',{status:'ok',response:event==='phx_join' ? {postgres_changes:changes} : {}}]))
      if (event==='phx_join') joins.push({tables:changes.map(change=>change.table),token:payload.access_token,send:(table,record,type='UPDATE')=>socket.send(JSON.stringify([join,null,topic,'postgres_changes',{
        ids:changes.map(change=>change.id),data:{schema:'public',table,type,commit_timestamp:new Date().toISOString(),errors:null,
          columns:Object.keys(record).map(name=>({name,type:'uuid'})),record}}]))})
    })
  })
  await page.goto('/login')
  await page.getByLabel('Email').fill(platformEmail)
  await page.getByLabel('Password',{exact:true}).fill(password)
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await page.waitForURL('/w/'+workspace)
  if (clock) await page.clock.install()
  const asked={badge:0,page:0,document:0}, waiting=new Set()
  page.on('request',request=>{
    const url=new URL(request.url())
    const kind=url.pathname==='/api/notifications' ? 'badge' : request.headers().rsc && !request.headers()['next-router-prefetch'] ? 'page'
      : request.resourceType()==='document' ? 'document' : null
    if (!kind) return
    asked[kind]++
    waiting.add(request)
  })
  for (const end of ['requestfinished','requestfailed']) page.on(end,request=>waiting.delete(request))
  // Lets time pass in short steps. Requests and the heartbeats of the connection get their answers in between, as they would in real time.
  async function later(ms) {
    for (let left=ms;left>0;left-=15_000) {
      await page.clock.runFor(Math.min(left,15_000))
      await pause(20)
      for (let n=0;n<200 && waiting.size;n++) await pause(10)
      waiting.clear()
    }
  }
  // Holds the answers for the next page until `release` is called.
  let release
  async function hold() {
    const open=new Promise(resolve=>{ release=resolve })
    await page.route('**/*',async route=>{
      if (route.request().headers().rsc) await open
      await route.continue().catch(()=>{})
    })
  }
  return {page,asked,joins,later,hold,release:async()=>{ release(); await page.unroute('**/*') },reset:()=>Object.assign(asked,{badge:0,page:0,document:0})}
}
const away=page=>page.evaluate(()=>{
  let hidden=true
  Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden})
  document.dispatchEvent(new Event('visibilitychange'))
  window.comeBack=()=>{ hidden=false; document.dispatchEvent(new Event('visibilitychange')) }
})
const back=page=>page.evaluate(()=>window.comeBack())
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))

test('a click shows at once that the next page is on its way',async t=>{
  const {page,hold,release}=await open(t)
  await page.goto(large+'/listening/sources?size=10')
  const sign=link=>link.locator('.pending-line[data-pending]')
  for (const link of [page.getByRole('navigation',{name:'Source pages'}).getByRole('link',{name:'Next'}),
    page.getByRole('navigation',{name:'Workspace navigation'}).getByRole('link',{name:'Reports',exact:true})]) {
    const address=page.url()
    await hold()
    await link.click()
    await sign(link).waitFor({timeout:500})
    assert.equal(page.url(),address)
    await release()
    await page.waitForURL(url=>url.href!==address)
    assert.equal(await page.locator('.pending-line[data-pending]').count(),0)
  }
})

test('the phone menu stays open with a sign until the chosen page is there',async t=>{
  const {page,hold,release}=await open(t,{width:390})
  await page.goto(large+'/listening/sources')
  await page.getByRole('button',{name:'Open workspace navigation menu'}).click()
  const menu=page.getByRole('navigation',{name:'Workspace navigation'})
  const link=menu.getByRole('link',{name:'Reports',exact:true})
  await hold()
  await link.click()
  await link.locator('.pending-line[data-pending]').waitFor({timeout:500})
  await release()
  await page.getByRole('heading',{level:1,name:'Reports'}).waitFor()
  await menu.waitFor({state:'hidden'})
  // The page that is already open has nothing to wait for.
  await page.getByRole('button',{name:'Open workspace navigation menu'}).click()
  await link.click()
  await menu.waitFor({state:'hidden'})
})

test('filters keep the page in place, show that they work, and clear again',async t=>{
  const {page,asked,hold,release,reset}=await open(t)
  await page.goto(large+'/listening/signals')
  const form=page.getByRole('form',{name:'Filter signals'}), search=form.getByLabel('Search content')
  await search.fill('nothing like this')
  reset()
  await hold()
  await form.getByRole('button',{name:'Apply filters'}).click()
  await page.locator('form[aria-label="Filter signals"][aria-busy=true] > .pending-line[data-pending]').waitFor({timeout:500})
  await release()
  await page.waitForURL(url=>url.searchParams.get('q')==='nothing like this')
  await page.locator('form[aria-label="Filter signals"]:not([aria-busy])').waitFor()
  assert.equal(await search.inputValue(),'nothing like this')
  await form.getByRole('link',{name:'Clear filters'}).click()
  await page.waitForURL(url=>!url.search)
  await page.waitForFunction(()=>document.querySelector('form[aria-label="Filter signals"] input[name=q]').value==='')
  await page.goBack()
  await page.waitForFunction(()=>document.querySelector('form[aria-label="Filter signals"] input[name=q]').value==='nothing like this')
  assert.equal(asked.document,0)

  await page.goto('/platform')
  reset()
  const invitations=page.locator('#pending-invitations')
  await invitations.getByLabel('Email or workspace').fill('nobody')
  await invitations.getByRole('button',{name:'Filter invitations'}).click()
  await page.waitForURL(url=>url.searchParams.get('invitationQuery')==='nobody' && url.hash==='#pending-invitations')
  assert.equal(asked.document,0)
})

test('coming back to a tab loads the page again only after a minute away',async t=>{
  const {page,asked,joins,later,reset}=await open(t,{clock:true,realtime:true})
  await page.goto(large+'/notifications')
  await page.getByRole('heading',{level:1}).waitFor()
  for (let n=0;n<20 && !joins.some(join=>join.tables.includes('portal_notification_wakeups'));n++) { await page.clock.runFor(100); await pause(50) }
  await page.clock.runFor(1000)
  await pause(300)
  reset()
  for (let n=0;n<3;n++) { await away(page); await back(page) }
  await page.clock.runFor(1000)
  await pause(300)
  assert.equal(asked.page,0,'three short looks at another tab')

  // Something arrives meanwhile: one reload, although the inbox and the portal both notice the return.
  await later(61_000)
  await pause(300)
  reset()
  await away(page)
  for (const join of joins) if (join.tables.includes('portal_notification_wakeups')) join.send('portal_notification_wakeups',{viewer:userId})
  await pause(200)
  await later(61_000)
  assert.equal(asked.page,0,'a hidden tab asks for nothing')
  await back(page)
  await page.clock.runFor(1000)
  await pause(500)
  assert.equal(asked.page,1)
})

for (const [realtime,least,most] of [[true,11,13],[false,55,61]]) test('an idle hour '+(realtime ? 'with' : 'without')+' Realtime asks for the badge '+(realtime ? 'every five minutes' : 'every minute'),async t=>{
  const {page,asked,later,reset}=await open(t,{clock:true,realtime})
  await page.goto(large+'/listening/sources')
  for (let n=0;n<20;n++) { await page.clock.runFor(100); await pause(50) }
  assert.equal(asked.badge,1,'opening a page asks once')
  reset()
  await later(3_600_000)
  assert.ok(asked.badge>=least && asked.badge<=most,String(asked.badge))
})

const collecting=on=>fetch(fixture+'/fixture-collecting',{method:'POST',body:JSON.stringify({collecting:on})})

test('Collect now answers at once and the run finishes after it',async t=>{
  await collecting('ready')
  t.after(()=>collecting(false))
  const collected=async()=>(await (await fetch(fixture+'/fixture-collecting')).json()).collected
  const {page}=await open(t), before=await collected()
  await page.goto(large+'/listening/sources')
  await page.getByRole('button',{name:'Collect now'}).click()
  await page.getByText('Collection started.').waitFor({timeout:2500})
  assert.equal(await collected(),before,'the provider is still busy')
  for (let n=0;n<50 && await collected()===before;n++) await pause(100)
  assert.equal(await collected(),before+1)
})

test('Sources reloads when a run changes, not every five seconds',async t=>{
  await collecting(true)
  t.after(()=>collecting(false))
  const {page,asked,joins,later,reset}=await open(t,{clock:true,realtime:true})
  await page.goto(large+'/listening/sources')
  await page.getByText('Collecting signals').first().waitFor()
  const runs=()=>joins.find(join=>join.tables.includes('sync_runs'))
  for (let n=0;n<40 && !runs();n++) { await page.clock.runFor(100); await pause(50) }
  const {role}=JSON.parse(Buffer.from(runs().token?.split('.')[1] ?? 'e30','base64url'))
  assert.equal(role,'authenticated','the first join must carry the sign-in, or the database refuses it')
  await pause(200)
  reset()
  await later(20_000)
  await pause(200)
  assert.equal(asked.page,0)
  runs().send('sync_runs',{workspace_id:largeWorkspace})
  await pause(200)
  await page.clock.runFor(700)
  await pause(300)
  assert.equal(asked.page,1,'a changed run shows at once')
  await later(31_000)
  await pause(300)
  assert.equal(asked.page,2,'without news it still looks every half minute')
})

test('new posts of a competitor are not announced, because the list behind the button leaves them out',async t=>{
  const {page,joins}=await open(t,{realtime:true}), source=n=>'c7800000-0000-4000-8000-'+String(n).padStart(12,'0')
  await page.goto(large+'/listening/signals')
  const posts=()=>joins.find(join=>join.tables.includes('signals'))
  for (let n=0;n<50 && !posts();n++) await pause(100)
  await pause(200)
  // The fixture knows source 101 as the one of a competitor. The number is the id of the post here too.
  for (const n of [101,1]) posts().send('signals',{id:source(n),workspace_id:largeWorkspace,source_id:source(n)},'INSERT')
  const news=page.getByRole('button',{name:/new signals? collected/})
  await news.waitFor()
  await pause(200)
  assert.match(await news.innerText(),/^1 new signal collected/)
})
