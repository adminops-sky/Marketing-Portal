import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { groupWorkspace,password,roleCases } from './supabase-fixture.mjs'

const origin = new URL(process.env.PORTAL_TEST_URL ?? 'http://localhost:3216')
assert.equal(origin.hostname,'localhost','Use a loopback test server.')
const playwright = process.env.PLAYWRIGHT_MODULE
const { chromium } = await import(playwright ? pathToFileURL(resolve(playwright)).href : 'playwright')
const ownerId = 'c7100000-0000-4000-8000-0000000000'+(30+roleCases.indexOf('owner'))
const staff = '/w/'+groupWorkspace+'/settings/team'
const headers = {'access-control-allow-origin':origin.origin,'access-control-allow-headers':'*','access-control-allow-methods':'POST'}
const since = '2026-12-28T07:10:00Z'
const answer = (status,chosen=null)=>({people:status ? {[ownerId]:status} : {},since:status ? {[ownerId]:since} : {},
  mine:{chosen,until:chosen==='meeting' ? '2026-12-28T13:20:00Z' : null}})

/** The page of the Owner, with this test in the place of the database for the two questions of presence. */
async function owner(t) {
  const browser = await chromium.launch({channel:'chromium'})
  t.after(()=>browser.close())
  const page = await browser.newPage({baseURL:origin.href,reducedMotion:'reduce'})
  await page.routeWebSocket('**/realtime/v1/websocket*',()=>{})
  page.setDefaultTimeout(8000)
  const beats = [], choices = [], problems = []
  const state = {beat:()=>({json:answer('active')}),choose:choice=>({json:answer(choice==='offline' ? null : choice ?? 'active',choice)})}
  page.on('pageerror',error=>problems.push(error.message))
  for (const [name,asked] of [['presence_beat',beats],['choose_presence',choices]]) await page.route('**/rest/v1/rpc/'+name,async route=>{
    if (route.request().method()==='OPTIONS') return route.fulfill({status:204,headers})
    const body = route.request().postDataJSON()
    assert.equal(body.wid,groupWorkspace)
    asked.push(body)
    const reply = await (name==='presence_beat' ? state.beat(body) : state.choose(body.choice))
    return reply ? route.fulfill({status:200,headers,...reply}) : route.abort()
  })
  await page.clock.install()
  await page.goto('/login')
  await page.getByLabel('Email').fill('owner@roles.test')
  await page.getByLabel('Password',{exact:true}).fill(password)
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await page.waitForURL(url=>url.pathname!=='/login')
  await page.goto(staff)
  const count = async wanted=>{
    for (let turn=0;turn<100 && beats.length<wanted;turn++) await new Promise(done=>setTimeout(done,20))
    assert.equal(beats.length,wanted)
  }
  return {page,beats,choices,problems,state,count,status:page.locator('#staff-members').getByText(/online\s*since 09:10/i)}
}

test('the status is there without a switch, everyone reads the note once, and chooses their own',async t=>{
  const {page,choices,problems,state,status} = await owner(t)
  await status.waitFor()
  assert.match(await page.locator('#staff-members [data-status]').innerText(),/^Online/)

  const note = page.getByRole('complementary',{name:'About presence'})
  await note.getByRole('button',{name:'OK'}).click()
  await note.waitFor({state:'detached'})
  await page.reload()
  await status.waitFor()
  assert.equal(await note.count(),0)

  const menu = page.getByRole('group',{name:'Your status'})
  await page.getByRole('button',{name:/Account menu/}).click()
  await menu.getByRole('menuitemradio',{name:'In a meeting for 1 hour'}).click()
  await menu.getByText('Your status: In a meeting until 15:20').waitFor()
  await menu.getByRole('menuitemradio',{name:/^Offline/}).click()
  await menu.getByText('Your status: Offline',{exact:true}).waitFor()
  assert.equal(await page.locator('#staff-members [data-status="offline"]').first().innerText(),'Offline')
  await menu.getByRole('menuitemradio',{name:'Busy'}).click()
  await menu.getByText('Your status: Busy',{exact:true}).waitFor()
  await page.locator('#staff-members [data-status="busy"]').waitFor()
  // A choice that was not saved does not look saved.
  state.choose = ()=>({status:403,json:{code:'42501',message:'permission denied'}})
  await menu.getByRole('menuitemradio',{name:'In a meeting for 1 hour'}).click()
  await page.getByText('Your status was not saved. Try again.').waitFor()
  assert.equal(await menu.getByRole('menuitemradio',{name:'Busy'}).getAttribute('aria-checked'),'true')
  state.choose = ()=>({json:answer('active')})
  await menu.getByRole('menuitemradio',{name:/^Online/}).click()
  await menu.getByText('Your status: Online').waitFor()
  assert.deepEqual(choices.map(({choice})=>choice),['meeting','offline','busy','meeting',null])
  assert.deepEqual(problems,[])
})

test('a beat goes out once a minute, survives sleep and a lost network, and a late answer never wins',async t=>{
  const {page,beats,problems,state,count,status} = await owner(t)
  await status.waitFor()
  await count(1)
  // Seconds without input, never a time of this computer.
  await page.clock.fastForward(60_000)
  await count(2)
  await page.clock.fastForward(60_000)
  await count(3)
  assert.ok(beats[2].idle>=118 && beats[2].idle<=135,'Two quiet minutes were sent as '+beats[2].idle)
  await page.keyboard.press('Shift')
  await page.clock.fastForward(60_000)
  await count(4)
  assert.ok(beats[3].idle>=58 && beats[3].idle<=70,'One quiet minute was sent as '+beats[3].idle)
  // Twenty minutes with the lid closed are one beat afterwards, not twenty.
  state.beat = ()=>({json:answer('away')})
  await page.clock.fastForward(1_200_000)
  await count(5)
  assert.ok(beats[4].idle>=1200)
  // The gap below counts from this answer, so it has to be there before the clock goes on.
  await page.locator('#staff-members [data-status="away"]').waitFor()

  // Without an answer the last one stays for a short gap, then nothing is claimed about anybody.
  state.beat = ()=>null
  await page.clock.fastForward(60_000)
  await count(6)
  await page.waitForTimeout(200)
  assert.equal(await status.count(),1)
  await page.clock.fastForward(60_000)
  await count(7)
  await page.clock.fastForward(60_000)
  await count(8)
  await status.waitFor({state:'detached'})
  state.beat = ()=>({json:answer('active')})
  await page.evaluate(()=>window.dispatchEvent(new Event('online')))
  await count(9)
  await status.waitFor()

  // The answer to an earlier beat arrives after a choice.
  let release
  state.beat = ()=>new Promise(done=>{ release=()=>done({json:answer('away')}) })
  await page.clock.fastForward(60_000)
  await count(10)
  await page.getByRole('button',{name:/Account menu/}).click()
  await page.getByRole('menuitemradio',{name:'Busy'}).click()
  await page.getByText('Your status: Busy',{exact:true}).waitFor()
  release()
  await page.waitForTimeout(300)
  assert.equal(await page.getByText('Your status: Busy',{exact:true}).count(),1)
  assert.deepEqual(problems,[])
})
