import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { googleClient, googleMappings, unmappedClient } from './google-fixture.mjs'
import { demoApi, demoId, demoPerson, demoWorkspace, email, groupWorkspace, largeWorkspace, password, platformEmail, roleCases, workspace } from './supabase-fixture.mjs'

const origin = new URL(process.env.PORTAL_TEST_URL ?? 'http://localhost:3216')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(origin.hostname),'Use a loopback test server')
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href : 'playwright')
const output = process.env.PORTAL_TEST_SCREENSHOTS
const base = '/w/'+workspace
const routes = [
  ['', 'Overview'],
  ['/portfolio', 'Company Portfolio'],
  ['/listening', 'Market Intelligence', 'Listening activity'],
  ['/listening/signals', 'Signals', 'None of your clients has a source yet'],
  ['/listening/sources', 'Sources', 'No sources registered'],
  ['/listening/businesses', 'Find businesses', 'Type a market word'],
  ['/listening/competitors', 'Competitor Watch', 'No competitor posts'],
  ['/listening/watch', 'Crisis watch', 'No unresolved alerts'],
  ['/listening/reports', 'Reports', 'No report snapshots'],
  ['/listening/google', 'Google reports', 'No clients available'],
  ['/operations', 'Operations overview'],
  ['/operations/tasks', 'Tasks', 'Fixture task'],
  ['/operations/projects', 'Projects', 'Launch project'],
  ['/operations/campaigns', 'Campaigns', 'No campaigns yet'],
  ['/operations/time', 'Time tracker'],
  ['/operations/accounts', 'Clients', 'No clients yet'],
  ['/assets', 'Files', 'No files in this workspace'],
  ['/settings/integrations', 'Integrations'],
  ['/team', 'User management'],
  ['/settings/team', 'Staff management'],
  ['/settings/team/departments', 'Departments'],
  ['/settings/roles', 'Workspace roles'],
  ['/profile', 'Profile'],
]

async function signIn(t,account,destination=base) {
  const browser=await chromium.launch(process.env.PORTAL_HEADLESS_SHELL ? {} : {channel:'chromium'})
  t.after(()=>browser.close())
  const page=await browser.newPage({baseURL:origin.href,reducedMotion:'reduce'})
  await page.routeWebSocket('**/realtime/v1/websocket*',()=>{})
  page.setDefaultTimeout(8000)
  await page.goto('/login')
  await page.getByLabel('Email').fill(account)
  await page.getByLabel('Password',{exact:true}).fill(password)
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await page.waitForURL(destination)
  return page
}

test('platform workspace routes render the expected content',async t=>{
  const page=await signIn(t,platformEmail)
  if (output) await mkdir(output,{recursive:true})
  const failures=[]
  page.on('pageerror',error=>failures.push(error.message))
  page.on('console',message=>{
    if (['error','warning'].includes(message.type())) failures.push(message.text().slice(0,180))
  })
  for (const [path,heading,content] of routes) {
    await t.test(path || 'overview',async()=>{
      failures.length=0
      const response=await page.goto(base+path)
      assert.equal(response.status(),200)
      assert.equal(await page.locator('h1').first().innerText(),heading)
      if (path==='/operations/time') await page.getByRole('rowheader',{name:/Fixture time entry/}).first().waitFor()
      else if (content) await page.getByText(content,{exact:true}).first().waitFor()
      await page.evaluate(()=>document.fonts.ready)
      for (const colorScheme of ['light','dark']) {
        await page.emulateMedia({colorScheme})
        for (const width of [320,375,390,768,1024,1440,1920]) {
          await page.setViewportSize({width,height:width===768 ? 320 : width<768 ? 780 : 900})
          const overflow=await page.evaluate(async()=>{
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
            return document.documentElement.scrollWidth-innerWidth
          })
          if (overflow>0) failures.push({width,colorScheme,overflow})
          if (output && [390,1440].includes(width)) {
            const name='workspace'+path.replaceAll('/','-')+'-'+colorScheme+'-'+width+'.png'
            await page.screenshot({path:resolve(output,name),animations:'disabled'})
          }
        }
      }
      assert.deepEqual(failures,[])
    })
  }
})

test('member sees assigned features and cannot open ungranted destinations directly',async t=>{
  const page=await signIn(t,email)
  for (const [path,heading] of routes) {
    const allowed=['','/operations','/operations/projects','/profile','/listening','/listening/signals',
      '/listening/sources','/listening/competitors','/listening/watch'].includes(path)
    await page.goto(base+path)
    assert.equal(await page.locator('h1').first().innerText(),allowed ? heading : 'Page unavailable',path)
    if (!allowed) assert.equal(await page.getByRole('heading',{name:heading,exact:true}).count(),0,path)
  }
})

// Deliberately use a restricted feature set independent of platform identity.
for (const role of roleCases) {
  test('workspace entry and direct access for '+role,async t=>{
    const gated=['pending','disabled'].includes(role)
    const page=await signIn(t,role+'@roles.test',gated ? '/pending-approval' : base)
    await page.goto(base+'/operations/projects')
    if (gated) {
      const title=role==='disabled' ? 'Account access suspended' : 'Waiting for approval'
      await page.getByRole('heading',{name:title}).waitFor()
      assert.equal((await page.request.get('/api/search?q=Launch')).status(),401)
      return
    }
    await page.getByText('Launch project',{exact:true}).waitFor()
    if (role==='custom') await page.locator('.workspace-role').getByText('Project reviewer').waitFor()
    assert.equal(await page.getByRole('button',{name:'Create project',exact:true}).count(),['owner','admin','manager'].includes(role) ? 1 : 0)
    assert.equal(await page.getByRole('button',{name:'Edit project Launch project'}).count(),['owner','admin'].includes(role) ? 1 : 0)
    await page.goto(base+'/operations/tasks')
    await page.getByRole('heading',{name:'Page unavailable'}).waitFor()
  })
}

test('mobile section jumps keep the heading visible when an earlier chart finishes loading',async t=>{
  const page=await signIn(t,platformEmail)
  await page.setViewportSize({width:390,height:780})
  const destination=page.locator('#dashboard-assigned-projects')
  const earlier=page.locator('#dashboard-member-progress')
  await earlier.getByRole('region',{name:'Due next'}).waitFor()
  // Force the same reflow even in browsers with automatic scroll anchoring.
  await earlier.evaluate(section=>{
    document.documentElement.style.overflowAnchor='none'
    section.setAttribute('data-dashboard-loading','')
  })
  for (const method of ['click','press']){
    await page.getByRole('button',{name:'Sections',exact:true}).click()
    const link=page.getByRole('menuitem',{name:'Assigned projects',exact:true})
    if(method==='click') await link.click()
    else await link.press('Enter')
    await page.locator('#dashboard-assigned-projects:focus').waitFor()
    if(method==='click') {
      await earlier.evaluate(section=>{
        section.style.paddingBottom='700px'
        section.removeAttribute('data-dashboard-loading')
      })
    }
    await page.waitForFunction(()=>{
      const top=document.querySelector('#dashboard-assigned-projects').getBoundingClientRect().top
      return top>=document.querySelector('.topbar').getBoundingClientRect().bottom && top<innerHeight/2
    })
    assert.equal(new URL(page.url()).hash,'#dashboard-assigned-projects')
    assert.ok(await destination.evaluate(node=>node===document.activeElement))
    await page.evaluate(()=>window.scrollTo(0,0))
  }
})

test('a section jump keeps its place when the code of an earlier chart arrives late',async t=>{
  const page=await signIn(t,platformEmail)
  await page.setViewportSize({width:390,height:780})
  let release, held=0
  const late=new Promise(resolve=>{release=resolve})
  await page.route('**/_next/static/chunks/**',async route=>{
    const response=await route.fetch(), body=await response.text()
    if (body.includes('Compare members')) {
      held++
      await late
    }
    await route.fulfill({response,body})
  })
  await page.reload({waitUntil:'commit'})
  const destination=page.locator('#dashboard-assigned-projects')
  await page.locator('#dashboard-member-progress').getByRole('region',{name:'Due next'}).waitFor()
  await destination.getByRole('table').waitFor()
  // Safari has no scroll anchoring to hide the move.
  await page.evaluate(()=>{document.documentElement.style.overflowAnchor='none'})
  const sections=page.getByRole('button',{name:'Sections',exact:true})
  // The late chart must not keep the rest of the page from answering clicks.
  // React sometimes draws the button again while the page loads, so it is looked up each time.
  await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(node=>
    node.textContent.trim()==='Sections' && Object.keys(node).some(key=>key.startsWith('__reactProps'))))
  await sections.click()
  await page.getByRole('menuitem',{name:'Assigned projects',exact:true}).click()
  await page.locator('#dashboard-assigned-projects:focus').waitFor()
  const top=()=>destination.evaluate(node=>Math.round(node.getBoundingClientRect().top))
  const before=await top()
  // The browser asks twice when React draws the chart again.
  assert.ok(held>0)
  release()
  await page.getByRole('region',{name:'Task activity chart'}).waitFor()
  await page.waitForFunction(()=>!document.querySelector('[data-dashboard-loading]'))
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  assert.ok(Math.abs(await top()-before)<=2,before+' to '+await top())
})

test('dashboard stays inside the viewport during chart resize and in forced colors',async t=>{
  const page=await signIn(t,platformEmail)
  const activity=page.locator('#dashboard-member-progress')
  const chart=activity.getByRole('region',{name:'Task activity chart'})
  const queue=activity.getByRole('region',{name:'Due next'})
  await chart.waitFor()
  assert.ok((await chart.boundingBox()).width>(await activity.boundingBox()).width*.9)
  assert.ok((await chart.boundingBox()).y<(await queue.boundingBox()).y)
  await activity.getByRole('link',{name:'View all tasks'}).waitFor()
  const jump=page.getByRole('navigation',{name:'Jump to dashboard section'})
  const trigger=jump.getByRole('button',{name:'Sections'})
  await trigger.focus()
  await page.keyboard.press('Enter')
  const menu=page.getByRole('menu')
  for(const group of ['Team','Workload','Clients and projects','Listening']) await menu.getByText(group,{exact:true}).waitFor()
  for(const section of ['client-accounts','assigned-projects']){
    await page.locator('#dashboard-'+section).waitFor()
    assert.equal(await menu.locator('a[href="#dashboard-'+section+'"]').count(),1)
  }
  await page.keyboard.press('Escape')
  await menu.waitFor({state:'hidden'})
  assert.ok(await trigger.evaluate(el=>el===document.activeElement))
  await trigger.click()
  await menu.getByRole('menuitem',{name:'Clients',exact:true}).click()
  await page.waitForURL(url=>url.hash==='#dashboard-client-accounts')
  await menu.waitFor({state:'hidden'})
  await page.locator('#dashboard-client-accounts:focus').waitFor()
  await page.waitForFunction(()=>{
    const top=document.getElementById('dashboard-client-accounts').getBoundingClientRect().top
    return top>=document.querySelector('.topbar').getBoundingClientRect().bottom && top<innerHeight/2
  })
  assert.equal(await page.locator('details[data-dashboard-section]').count(),0)
  for(const section of ['client-accounts','assigned-projects']){
    const cell=page.locator('#dashboard-'+section).getByRole('cell').filter({hasText:'3 / 4'})
    assert.deepEqual(await cell.getByRole('progressbar').evaluate(bar=>[bar.ariaValueNow,bar.ariaValueMax]),['3','4'])
  }
  await page.getByRole('region',{name:'Team totals',exact:true}).getByRole('link',{name:/Team members/}).press('Enter')
  await page.locator('#dashboard-team-performance:focus-within').waitFor()
  await page.locator('[data-slot=chart] .recharts-surface').first().waitFor()
  await page.evaluate(()=>document.fonts.ready)
  await page.emulateMedia({forcedColors:'active'})
  for (const width of [1440,320,1920,375,640,320]) {
    await page.setViewportSize({width,height:450})
    const widths=await page.evaluate(async()=>{
      const sizes=[document.documentElement.scrollWidth]
      for(let frame=0;frame<2;frame++) {
        await new Promise(resolve=>requestAnimationFrame(resolve))
        sizes.push(document.documentElement.scrollWidth)
      }
      return sizes
    })
    assert.ok(widths.every(value=>value<=width),width+'px viewport, body widths '+widths)
    const rendered=await page.locator('[data-slot=chart] .recharts-surface').first().boundingBox()
    assert.ok(rendered && rendered.width>100 && rendered.height>0,'Chart must remain visible at '+width)
  }
})

test('listening dashboards lead with full-width observations and visible evidence',async t=>{
  const page=await signIn(t,platformEmail)
  await page.goto('/w/'+largeWorkspace+'/listening')
  const main=page.locator('#workspace-main')
  const plot=main.locator('[data-slot=chart]').first()
  const evidence=main.getByRole('heading',{name:'Topic clusters'})
  await plot.waitFor()
  await evidence.waitFor()
  for(const width of [1440,390]){
    await page.setViewportSize({width,height:900})
    const box=await plot.boundingBox()
    assert.ok(box.width>=(await main.boundingBox()).width*.8)
    assert.ok(box.y+box.height<=(await evidence.boundingBox()).y)
  }
  // Competitor Watch draws each share once, inside the table.
  await page.goto('/w/'+largeWorkspace+'/listening/competitors')
  const share=main.getByRole('table',{name:'Share of voice by brand'}).getByRole('row',{name:/Studio A/})
  await share.getByText('75%').waitFor()
  assert.equal(await main.locator('meter').count(),2)
  assert.equal(await share.locator('meter').evaluate(meter=>meter.value),.75)
})

test('a review is saved in place, and a signal leads back to the same rows',async t=>{
  const page=await signIn(t,platformEmail)
  const list='/w/'+largeWorkspace+'/listening/signals?q=5000&period=30d&page=2', address=()=>{ const {pathname,search}=new URL(page.url()); return pathname+search }
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.goto(list)
  const first=page.getByRole('article').first(), last=page.getByRole('article').last()
  await first.getByRole('button',{name:/^Pending\. Change the status/}).click()
  await page.getByRole('menuitem',{name:'Important',exact:true}).click()
  await page.getByText('Review saved.',{exact:true}).waitFor()
  await first.getByRole('button',{name:/^Neutral\. Change the sentiment/}).click()
  await page.getByRole('menuitem',{name:'Negative',exact:true}).click()
  await first.getByRole('button',{name:/^Negative/}).waitFor()
  assert.equal(address(),list)
  await page.reload()
  await first.getByRole('button',{name:/^Important/}).waitFor()
  await first.getByRole('button',{name:/^Negative/}).waitFor()
  // A number nobody reported is left out, never shown as 0.
  assert.equal(await first.getByText(/^(Shares|Views)/).count(),0)
  await last.getByText('Views 900').waitFor()
  await last.getByRole('link',{name:'Source 001',exact:true}).click()
  await page.getByRole('heading',{level:1,name:'Facebook Page post'}).waitFor()
  await page.getByText('No comments collected',{exact:true}).waitFor()
  assert.equal(await page.getByRole('complementary',{name:'Signal details'}).getByText('900').count(),1)
  await page.getByRole('link',{name:'Back to Signals'}).click()
  await page.getByText('12 matching signals').waitFor()
  assert.deepEqual([...new URL(page.url()).searchParams].sort(),[...new URL(list,origin).searchParams].sort())
  await page.goto('/w/'+largeWorkspace+'/listening/competitors')
  await page.getByRole('article').first().waitFor()
  assert.deepEqual(errors,[])
})

test('topics and labels open in one sheet from both pages, and closing keeps the filters',async t=>{
  const page=await signIn(t,platformEmail)
  for (const [path,tab] of [['signals?q=5000','Topics'],['competitors?q=5000','Post categories']]) {
    await page.goto('/w/'+largeWorkspace+'/listening/'+path)
    await page.getByRole('button',{name:'Topics and labels'}).click()
    await page.getByRole('dialog',{name:'Topics and labels'}).getByRole('tab',{name:tab,exact:true,selected:true}).waitFor()
    await page.keyboard.press('Escape')
    await page.waitForURL(url=>!url.searchParams.has('settings') && url.searchParams.get('q')==='5000')
    await page.getByRole('dialog').waitFor({state:'hidden'})
  }
})

test('Google defaults to a mapped client while preserving an explicit unmapped selection',async t=>{
  const page=await signIn(t,platformEmail)
  const path='/w/'+largeWorkspace+'/listening/google?from=2026-01-08&to=2026-01-14'
  await page.goto(path)
  await page.getByRole('region',{name:'Headline metrics'}).waitFor()
  await page.goto(path+'&client='+unmappedClient)
  await page.getByText('Client resource needed',{exact:true}).waitFor()
  assert.equal(await page.getByRole('region',{name:'Headline metrics'}).count(),0)
  assert.equal(await page.getByRole('link',{name:'Export CSV'}).count(),0)
})

test('Google reports keep source, client and resource scope through CSV export and retired bookmarks',async t=>{
  const page=await signIn(t,platformEmail)
  const period='from=2026-01-08&to=2026-01-14'
  const path='/w/'+largeWorkspace+'/listening/google?'+period
  for (const row of googleMappings) {
    await page.goto(path+'&source='+row.source+'&mapping='+row.id)
    await page.getByText(row.resource_name,{exact:true}).last().waitFor()
    const breakdown=page.getByRole('region',{name:/breakdown table/})
    const metrics=page.getByRole('region',{name:'Headline metrics'})
    const [group,measure]={
      ads:['Ad traffic','Clicks'],ga4:['Engagement','Engaged sessions'],search_console:['Search visibility','Impressions'],
    }[row.source]
    const option=metrics.getByRole('group',{name:group}).getByRole('button',{name:new RegExp('^'+measure)})
    await option.click()
    assert.equal(await option.getAttribute('aria-pressed'),'true')
    await page.getByText(measure+' in the current and previous periods.',{exact:true}).waitFor()
    assert.equal(await page.evaluate(()=>document.activeElement?.id),'google-trend')
    if(row.source==='ads'){
      const spend=breakdown.getByRole('link',{name:'Spend',exact:true})
      const first=breakdown.getByRole('rowheader').first()
      await first.filter({hasText:'Autumn collection'}).waitFor()
      await spend.click()
      await first.filter({hasText:'Summer collection'}).waitFor()
      await first.getByRole('button').click()
      const dialog=page.getByRole('dialog')
      await dialog.getByText('Selected period compared with previous').waitFor()
      await dialog.getByText('Unavailable',{exact:true}).first().waitFor({state:'attached'})
      await page.keyboard.press('Escape')
      await dialog.waitFor({state:'hidden'})
      await page.getByText(/Recent conversions can arrive later/).waitFor()
    } else if(row.source==='search_console'){
      await page.getByText(/Search Console omits some queries/).waitFor()
      await page.getByText(/privacy, top-row limits/).waitFor()
    } else {
      await page.getByText(/Users are distinct across the exact range/).waitFor()
    }
    const link=await page.getByRole('link',{name:'Export CSV'}).getAttribute('href')
    const exported=await page.request.get(link)
    assert.equal(exported.status(),200)
    const csv=await exported.text()
    assert.ok(csv.includes(row.resource_id) && csv.includes('Previous') && csv.includes('Selected'))
    for (const other of googleMappings) if (other!==row) assert.ok(!csv.includes(other.resource_id))
    assert.equal((await page.request.get(link.replace(googleClient,workspace))).status(),404)
    await page.setViewportSize({width:320,height:720})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
  }
  await page.goto(path+'&source=gtm&mapping='+workspace)
  await page.locator('#workspace-main').getByText(/That report is no longer available/).waitFor()
  assert.equal(await page.getByText(/tag manager/i).count(),0)
  await page.goto('/w/'+largeWorkspace+'/listening/google?from=2026-01-10&to=2026-01-01')
  await page.getByRole('alert').filter({hasText:'Choose valid dates'}).waitFor()
  assert.equal(await page.getByRole('link',{name:'Export CSV'}).count(),0)
})

test('operations keeps board and timer actions in reach while dates change',async t=>{
  const page=await signIn(t,platformEmail)
  await page.setViewportSize({width:390,height:780})
  await page.goto(base+'/operations')
  const main=page.locator('#workspace-main')
  const board=main.getByRole('link',{name:'Task board',exact:true})
  const tracker=main.getByRole('link',{name:'Time tracker',exact:true})
  assert.equal(await board.getAttribute('href'),base+'/operations/tasks?layout=board')
  assert.equal(await tracker.getAttribute('href'),base+'/operations/time')
  for(const link of [board,tracker]){
    const bounds=await link.boundingBox()
    assert.ok(bounds && bounds.y>=0 && bounds.y+bounds.height<780)
  }
  const dates=main.getByRole('button',{name:/^Task progress dates: /})
  await dates.click()
  await page.getByRole('menuitemradio',{name:'Last 7 days',exact:true}).click()
  await page.waitForURL(url=>url.searchParams.get('range-mission-review')==='last7')
  await main.getByRole('region',{name:'Due next'}).waitFor()
  assert.equal(await main.getByRole('region',{name:'Current timers'}).count(),0)
  await main.getByRole('heading',{name:'Average rating'}).waitFor()
  await dates.click()
  await page.getByRole('menuitemradio',{name:'This month',exact:true}).click()
  await page.waitForURL(url=>!url.searchParams.has('range-mission-review'))
  await board.click()
  await page.waitForURL(base+'/operations/tasks?layout=board')
})

test('project-only operations hides task and timer controls',async t=>{
  const page=await signIn(t,email)
  await page.goto(base+'/operations')
  const main=page.locator('#workspace-main')
  await main.getByRole('link',{name:/Projects/}).waitFor()
  assert.equal(await main.getByRole('link',{name:/Task board|Time tracker|Fortnight review/}).count(),0)
  assert.equal(await main.getByRole('button',{name:/^Task progress dates/}).count(),0)
})

test('task filters and the board status picker work from the keyboard',async t=>{
  const page=await signIn(t,platformEmail)
  const warnings=[]
  page.on('console',message=>{
    if(/unique.*key|child in a list|same key|hydration failed/i.test(message.text())) warnings.push(message.text())
  })
  await page.setViewportSize({width:390,height:780})
  await page.goto(base+'/operations/tasks')
  const list=page.getByRole('table',{name:'Task list'})
  await list.getByRole('button',{name:'Move task Fixture task',exact:true}).waitFor()
  await list.getByRole('button',{name:'Assignee Unassigned for Fixture task',exact:true}).waitFor()
  const filters=page.getByRole('search',{name:'Task filters'})
  assert.equal(await filters.getByRole('combobox',{name:'Duration',exact:true}).count(),0)
  const summary=filters.locator('summary')
  await summary.press('Enter')
  await filters.getByRole('combobox',{name:'Duration',exact:true}).waitFor()
  await summary.press('Enter')
  await page.getByRole('link',{name:'Board',exact:true}).click()
  const board=page.getByRole('region',{name:'Task board',exact:true})
  await board.getByText('Fixture task',{exact:true}).waitFor()
  await board.getByRole('button',{name:'Move task Fixture task',exact:true}).waitFor()
  const jump=page.getByRole('combobox',{name:'Jump to task status'})
  await jump.press('Enter')
  await page.getByRole('option',{name:/Completed/}).waitFor()
  // Wait for keyboard focus in the popup before sending the next key.
  await page.locator('[role="option"][data-highlighted]:focus').waitFor()
  await page.keyboard.press('End')
  await page.getByRole('option',{name:/Cancelled/}).and(page.locator('[data-highlighted]')).waitFor()
  await page.keyboard.press('Enter')
  await page.waitForFunction(el=>el.scrollLeft>0,await board.elementHandle())
  const last=board.getByRole('heading',{name:'Cancelled',exact:true})
  await page.waitForFunction(()=>document.activeElement.closest('[data-status]')?.dataset.status==='cancelled')
  const box=await last.boundingBox()
  assert.ok(box && box.x>=0 && box.x+box.width<=390)
  await page.getByRole('link',{name:'List',exact:true}).click()
  await page.getByRole('table',{name:'Task list'}).waitFor()
  assert.deepEqual(warnings,[])
})

test('time report links reach readable hours and return to the time log',async t=>{
  const page=await signIn(t,platformEmail)
  await page.goto(base+'/operations/time')
  const nav=page.getByRole('navigation',{name:'Time reports'})
  const hours=page.locator('main section#working-hours')
  await hours.waitFor({state:'attached'})
  assert.equal(await hours.isVisible(),true)
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:780})
    await nav.getByRole('link',{name:'Working hours'}).press('Enter')
    await page.waitForFunction(()=>document.activeElement.id==='working-hours')
    await hours.getByRole('rowheader',{name:'Fixture teammate'}).waitFor()
    const region=hours.getByRole('region',{name:'Working hours by member table'})
    // A narrow screen scrolls the table sideways in its own box, never the page.
    assert.equal(await region.evaluate(node=>getComputedStyle(node).overflowX),'auto')
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
    await region.getByText('50%',{exact:true}).waitFor()
    await nav.getByRole('link',{name:'Time log'}).press('Enter')
    await page.waitForFunction(()=>document.activeElement.id==='time-log-title')
  }
})

test('pending time entries are approved together from the list',async t=>{
  const page=await signIn(t,platformEmail)
  await page.goto(base+'/operations/time?status=pending')
  const bar=page.getByRole('group',{name:'Selected entries'})
  await page.getByRole('checkbox',{name:'Select First pending entry'}).check()
  await bar.getByText('1 entry selected').waitFor()
  await page.getByRole('checkbox',{name:'Select this page'}).check()
  await bar.getByText('2 entries selected').waitFor()
  await bar.getByRole('button',{name:'Approve'}).click()
  await page.getByRole('menuitem',{name:'4 stars'}).click()
  await page.locator('[data-sonner-toast]').filter({hasText:'2 entries approved.'}).waitFor()
  await page.getByText('No matching time entries',{exact:true}).waitFor()
})

test('a task opens as a record and the way back keeps the list',async t=>{
  const page=await signIn(t,platformEmail)
  await page.goto(base+'/operations/tasks?sort=title&size=30')
  await page.getByRole('table',{name:'Task list'}).getByRole('link',{name:'Fixture task'}).click()
  await page.getByRole('heading',{name:'Fixture task',level:1}).waitFor()
  const facts=page.getByRole('complementary',{name:'Task details'})
  await facts.getByText('Due',{exact:true}).waitFor()
  await page.getByRole('link',{name:'Back to tasks'}).click()
  await page.waitForURL(url=>!url.searchParams.has('task'))
  const query=new URL(page.url()).searchParams
  assert.deepEqual([query.get('sort'),query.get('size')],['title','30'])
})

test('company portfolio compares saved observations per provider on mobile and desktop',async t=>{
  const page=await signIn(t,platformEmail)
  for (const [i,network] of ['Facebook','Instagram','TikTok','Meta ads'].entries()) {
    await page.goto('/w/'+largeWorkspace+'/portfolio?days=7&asOf=2026-01-14&account=c7a30000-0000-4000-8000-00000000000'+i)
    await page.getByRole('heading',{name:new RegExp('Company '+i)}).waitFor()
    await page.getByRole('navigation',{name:'Company platforms'}).getByRole('link',{name:new RegExp('^'+network+' [0-9]+ ')}).waitFor()
    await page.getByText('+7 vs previous',{exact:true}).first().waitFor()
    await page.getByRole('rowheader',{name:/Launch/}).waitFor()
    const measure=['One-day Views','One-day Reach','Likes','Rolling 30-day Clicks'][i]
    const measures=page.getByRole('group',{name:'Choose the measure to plot'})
    await measures.getByRole('button',{name:new RegExp('^'+measure+' ')}).click()
    assert.equal(await measures.locator('[aria-pressed=true]').count(),1)
    const graph=page.getByRole('region',{name:measure+' by observation day',exact:true})
    await graph.locator('svg.recharts-surface').waitFor()
    await graph.getByText('Daily values',{exact:true}).click()
    await graph.locator('dd').getByText('0',{exact:true}).waitFor()
    assert.equal(await graph.locator('dd').getByText('Unavailable',{exact:true}).count(),6)
    if(i<3) await page.getByRole('heading',{name:/by period end \(UTC\)|by publication day \(Cairo\)/}).waitFor()
    assert.equal(await page.getByRole('button',{name:'Disconnect'}).count(),0)
    for (const width of [320,768,1440]) {
      await page.setViewportSize({width,height:800})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
    }
  }
})

test('Lyra layout keeps the Google plot above its data disclosure and breakdown',async t=>{
  const page=await signIn(t,platformEmail)
  if(output) await mkdir(output,{recursive:true})
  await page.evaluate(()=>localStorage.setItem('jupiter-theme','dark'))
  await page.goto('/w/'+largeWorkspace+'/listening/google?source=ads&mapping='+googleMappings[0].id+'&from=2026-01-08&to=2026-01-14')
  const failures=[]
  const trend=page.locator('section').filter({has:page.getByRole('heading',{name:'Daily trend',exact:true})}).last()
  const plot=trend.locator('svg.recharts-surface')
  const disclosure=trend.getByText('View daily values')
  const breakdown=page.getByRole('heading',{name:'Source breakdown',exact:true})
  const metrics=page.getByRole('region',{name:'Headline metrics'})
  for(const width of [1920,1440,1200,1024,768,390,320]){
    await page.setViewportSize({width,height:900})
    await plot.evaluate(node=>document.fonts.ready.then(()=>new Promise(resolve=>{
      requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(node.clientHeight)))
    })))
    const [chart,details,table]=await Promise.all([plot.boundingBox(),disclosure.boundingBox(),breakdown.boundingBox()])
    const trendWidth=(await trend.boundingBox()).width
    if(!chart || !details || !table || chart.height<180 || chart.width<trendWidth*.85 || details.y>=(await metrics.boundingBox()).y || chart.y+chart.height>details.y || details.y>table.y){
      failures.push({width,chart,details,table})
    }
    const wrapped=await metrics.locator('button > span[dir=ltr]').evaluateAll(nodes=>nodes
      .filter(node=>node.clientHeight>parseFloat(getComputedStyle(node).lineHeight)+1 || node.scrollWidth>node.clientWidth)
      .map(node=>node.textContent))
    if(wrapped.length) failures.push({width,wrapped})
    if(output && [1440,390].includes(width)) await metrics.screenshot({path:output+'/google-metrics-'+width+'.png'})
    if(output && [1920,390].includes(width)) await trend.screenshot({path:output+'/google-trend-'+width+'.png'})
  }
  assert.deepEqual(failures,[])
  assert.equal(await trend.locator('[data-slot="chart"]').evaluate(node=>getComputedStyle(node).aspectRatio),'auto')
  await disclosure.click()
  await page.getByRole('region',{name:'Daily trend values table'}).getByRole('table').waitFor()
})

test('Lyra dropdowns fit short screens and preserve keyboard selection and filter values',async t=>{
  const page=await signIn(t,platformEmail)
  if(output) await mkdir(output,{recursive:true})
  for(const [theme,width] of [['dark',390],['light',1280]]){
    await page.setViewportSize({width,height:width===390?490:900})
    await page.evaluate(theme=>localStorage.setItem('jupiter-theme',theme),theme)
    await page.goto(base+'/operations/time')
    const log=page.getByRole('region',{name:'Time log',exact:true})
    await log.getByRole('figure',{name:'Approved share of logged time'}).getByText('100%').waitFor()
    const period=log.getByRole('combobox',{name:'Period',exact:true})
    const [unit,reportLink]=await Promise.all([
      log.getByRole('combobox',{name:'Display time in'}).boundingBox(),
      log.getByRole('link',{name:'View task time'}).boundingBox(),
    ])
    assert.ok(unit && reportLink && Math.abs(unit.y+unit.height-reportLink.y-reportLink.height)<=1)
    await period.scrollIntoViewIfNeeded()
    if(output) await page.screenshot({path:output+'/time-'+theme+'.png'})
    await period.focus()
    await page.keyboard.press('Enter')
    const list=page.getByRole('listbox')
    await list.waitFor()
    assert.equal(await list.getByRole('option',{selected:true}).count(),1)
    const box=await list.boundingBox()
    assert.ok(box.x>=0 && box.x+box.width<=width+1 && box.y>=0
      && box.y+box.height<=page.viewportSize().height+1,JSON.stringify(box))
    if(output) await page.screenshot({path:output+'/time-menu-'+theme+'.png'})
    await page.keyboard.press('Escape')
    await list.waitFor({state:'hidden'})
    assert.ok(await period.evaluate(node=>node===document.activeElement))
    await period.press('Enter')
    // The list shows a moment before it takes focus, and keys pressed in between are lost.
    await list.getByRole('option',{selected:true}).and(page.locator(':focus')).waitFor()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await log.getByRole('button',{name:'Apply filters'}).click()
    await page.waitForURL(url=>url.searchParams.has('period') && url.searchParams.get('period')!=='all')
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
  }
  await page.goto('/notifications')
  await page.getByRole('navigation',{name:'Date range'}).getByRole('link',{name:'7 days',exact:true}).click()
  await page.waitForURL(url=>url.searchParams.get('range')==='7')
})

test('a member without account and portfolio access cannot open provider data or start authorization',async t=>{
  const page=await signIn(t,email)
  const params=new URLSearchParams({workspace:largeWorkspace,client:googleClient,mapping:googleMappings[0].id,
    source:'ads',from:'2026-01-08',to:'2026-01-14'})
  assert.equal((await page.request.get('/api/google/export?'+params)).status(),404)
  assert.equal((await page.request.get('/api/auth/tiktok/login?workspace='+largeWorkspace)).status(),404)
  await page.goto('/w/'+largeWorkspace+'/portfolio')
  await page.getByRole('heading',{name:'Page unavailable'}).waitFor()
  assert.equal(await page.getByRole('rowheader',{name:/Launch/}).count(),0)
})

test('a stale company account link never substitutes another account’s observations',async t=>{
  const page=await signIn(t,platformEmail)
  await page.goto('/w/'+largeWorkspace+'/portfolio?days=7&asOf=2026-01-14&account='+workspace)
  assert.equal(await page.getByRole('heading',{name:/Company 0/}).count(),0)
  await page.getByText('Company account unavailable',{exact:true}).waitFor()
  await page.getByRole('link',{name:'View available accounts'}).click()
  await page.getByRole('heading',{name:/Company 0/}).waitFor()
  await page.getByText('2 of 7 days observed',{exact:true}).waitFor()
  await page.getByText('1 of 7 days observed in the previous period.',{exact:true}).waitFor()
  await page.getByRole('navigation',{name:'Company platforms'}).getByRole('link',{name:/^Instagram /}).click()
  await page.getByRole('heading',{name:/Company 1/}).waitFor()
  const params=new URL(page.url()).searchParams
  assert.equal(params.get('days'),'7')
  assert.equal(params.get('asOf'),'2026-01-14')
  await page.getByRole('link',{name:'Connections',exact:true}).press('Enter')
  await page.waitForFunction(()=>document.activeElement.id==='portfolio-connection')
})

test('search payload opens with a full page of administrator shortcuts',async t=>{
  const page=await signIn(t,platformEmail)
  await page.goto('/w/'+largeWorkspace+'/settings/integrations')
  const first=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/search')
  await page.getByRole('button',{name:'Search',exact:true}).click()
  const response=await first
  assert.equal(response.status(),200)
  assert.match(response.headers()['cache-control'],/private, no-store/)
  const bytes=await response.body()
  assert.ok(bytes.length>=2048,'Exercise the large JSON response in Chromium')
  const {results}=JSON.parse(bytes.toString())
  assert.equal(results.length,20)
  const dialog=page.getByRole('dialog',{name:'Search Marketing Portal'})
  await dialog.getByRole('status').filter({hasText:'20 results'}).waitFor()
  assert.equal(await dialog.getByRole('option').count(),results.length)
})

test('Integration settings separate demos from usable connections and show missing TikTok setup',async t=>{
  const page=await signIn(t,platformEmail)
  await page.goto('/w/'+largeWorkspace+'/settings/integrations')
  const social=page.getByRole('region',{name:'Social accounts',exact:true})
  await social.waitFor()
  await social.getByText('Facebook', {exact:true}).waitFor()
  await social.getByText('Instagram', {exact:true}).waitFor()
  await social.getByText('TikTok', {exact:true}).waitFor()
  await social.getByText(/TikTok Login Kit/).waitFor()
  assert.equal(await social.getByRole('link',{name:'Connect TikTok'}).count(),0)
  assert.equal(await social.getByText(/Company [0-9]|Connected/).count(),0)
  assert.equal(await social.getByText('Not connected',{exact:true}).count(),3)
  // Services nobody set up are a choice, so nothing is counted on the page or in the menu.
  await page.getByText('Nothing needs your input',{exact:true}).waitFor()
  assert.equal(await page.locator('.nav-count').count(),0)
  for (const width of [320,768,1440]) {
    await page.setViewportSize({width,height:800})
    assert.ok(await social.evaluate(el=>el.scrollWidth<=el.clientWidth))
    if (output) await social.screenshot({path:resolve(output,'social-settings-'+width+'.png')})
  }
  const drawer=page.getByRole('dialog'), leave=page.getByRole('alertdialog',{name:'Leave without saving?'})
  for (const [name,key,secret,network,row] of [['Meta','Meta app ID','Meta app secret','meta','Facebook and Instagram'],['TikTok','TikTok client key','TikTok client secret','tiktok','TikTok']]) {
    await social.getByRole('button',{name:'Set up '+row,exact:true}).click()
    await drawer.getByRole('heading',{name:row,exact:true}).waitFor()
    await drawer.getByText(name+' API credentials',{exact:true}).click()
    await drawer.getByLabel(key,{exact:true}).fill(network==='meta'?'123456':'fixture-key')
    // A press beside the drawer closes it, but asks first when something was typed.
    await page.mouse.click(5,400)
    await leave.getByRole('button',{name:'Keep editing'}).click()
    await leave.waitFor({state:'hidden'})
    assert.equal(await drawer.getByLabel(key,{exact:true}).inputValue(),network==='meta'?'123456':'fixture-key')
    const input=drawer.getByLabel(secret,{exact:true})
    assert.equal(await input.getAttribute('type'),'password')
    await input.fill('fixture-only-secret')
    await drawer.getByRole('checkbox',{name:'Set '+name+' app credentials for all workspaces'}).check()
    await drawer.getByRole('button',{name:'Save '+name+' credentials'}).click()
    await page.waitForURL(url=>url.searchParams.get('social')===network)
    await drawer.getByRole('status').filter({hasText:name+' app credentials saved'}).waitFor()
    await page.reload()
    await drawer.getByRole('checkbox',{name:'Replace '+name+' app credentials for all workspaces',includeHidden:true}).waitFor({state:'attached'})
    assert.ok(!page.url().includes('fixture-only-secret'))
    assert.ok(!(await page.content()).includes('fixture-only-secret'))
    await page.mouse.click(5,400)
    await drawer.waitFor({state:'hidden'})
    assert.equal(new URL(page.url()).search,'','a closed drawer leaves nothing in the address')
  }
  // A changed menu is not saved either, so the drawer asks before it closes.
  await page.getByRole('button',{name:/ AI setup$/}).click()
  await choose(drawer,'Active provider','Keyword rules only')
  await page.mouse.click(5,400)
  await leave.getByRole('button',{name:'Leave without saving'}).click()
  await drawer.waitFor({state:'hidden'})
  // The same link opens the drawer again after it was closed, without the old answer or the old question.
  for (const close of ['Back','Escape','']) {
    await social.getByRole('link',{name:'Set up Instagram'}).click()
    await drawer.getByRole('link',{name:'Connect with Facebook'}).waitFor()
    assert.equal(await drawer.getByText('app credentials saved').count(),0)
    if (close==='Escape') await page.keyboard.press('Escape')
    if (close==='Back') {
      const app=drawer.getByLabel('Meta app ID',{exact:true})
      await drawer.getByText('Meta API credentials',{exact:true}).click()
      await app.fill('654321')
      // A link in the drawer opens another page, so it asks too.
      await drawer.getByRole('link',{name:'Connect with Facebook'}).click()
      await leave.getByRole('button',{name:'Keep editing'}).click()
      await leave.waitFor({state:'hidden'})
      await page.evaluate(()=>history.back())
      await leave.getByRole('button',{name:'Keep editing'}).click()
      await leave.waitFor({state:'hidden'})
      assert.equal(await app.inputValue(),'654321')
      await page.evaluate(()=>history.back())
      await leave.getByRole('button',{name:'Leave without saving'}).click()
    }
    if (close) await drawer.waitFor({state:'hidden'})
  }
  const login=await page.request.get('/api/auth/meta/login?workspace='+largeWorkspace,{maxRedirects:0})
  assert.equal(login.status(),307)
  const target=new URL(login.headers().location)
  assert.equal(target.hostname,'www.facebook.com')
  assert.equal(target.searchParams.get('client_id'),'123456')
  assert.equal(target.searchParams.has('client_secret'),false)
  const redirect='http://localhost:3000/api/auth/meta/callback'
  assert.equal(target.searchParams.get('redirect_uri'),redirect)
  assert.ok(await drawer.getByText(redirect,{exact:true}).isVisible())
  assert.equal(await drawer.getByRole('link',{name:'Meta app 123456'}).getAttribute('href'),'https://developers.facebook.com/apps/123456/')
  const callback='/api/auth/meta/callback?error=access_denied&state='+target.searchParams.get('state')
  const denied=await page.request.get(callback,{maxRedirects:0})
  assert.equal(new URL(denied.headers().location).searchParams.get('meta'),'cancelled')
  assert.equal((await page.request.get(callback,{maxRedirects:0})).status(),400)
  await page.keyboard.press('Escape')
  await drawer.waitFor({state:'hidden'})
  await social.getByRole('link',{name:'Open Company Portfolio'}).click()
  await page.waitForURL('/w/'+largeWorkspace+'/portfolio')
})

test('project directory keeps mobile actions visible and searches beyond the first page',async t=>{
  const page=await signIn(t,platformEmail)
  await page.setViewportSize({width:320,height:700})
  const path='/w/'+largeWorkspace+'/operations/projects'
  await page.goto(path)
  const edit=page.getByRole('button',{name:'Edit project Project 001',exact:true})
  const box=await edit.boundingBox()
  assert.ok(box && box.x>=0 && box.x+box.width<=320)
  await edit.press('Enter')
  await page.getByRole('dialog').getByLabel('Project name').waitFor()
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>document.activeElement.getAttribute('aria-label')==='Edit project Project 001')
  const search=page.getByRole('searchbox',{name:'Project name'})
  await search.fill('101')
  await search.press('Enter')
  await page.getByText('Project 101',{exact:true}).waitFor()
  // The first rows can still be in the document, hidden, when the search is faster than the page.
  await page.getByText('Project 001',{exact:true}).waitFor({state:'hidden'})
  await page.getByRole('link',{name:'Project 101',exact:true}).click()
  await page.getByRole('heading',{name:'Project 101',exact:true}).waitFor()
  await page.getByRole('link',{name:'Back to projects'}).click()
  assert.equal(await search.inputValue(),'101')
  await search.fill('no match')
  await search.press('Enter')
  await page.getByText('No matching projects').waitFor()
  await page.getByRole('link',{name:'Clear filters'}).click()
  await page.getByText('Project 001',{exact:true}).waitFor()
})

test('campaign directory recovers stale pages and filters before pagination',async t=>{
  const page=await signIn(t,platformEmail)
  const path='/w/'+largeWorkspace+'/operations/campaigns'
  await page.goto(path+'?page=99')
  await page.getByText('Launch 1',{exact:true}).waitFor()
  await page.getByText('Showing 1 - 10 of 20',{exact:true}).waitFor()
  await page.getByRole('link',{name:'100',exact:true}).click()
  await page.getByText('Showing 1 - 20 of 20',{exact:true}).waitFor()
  await page.getByRole('combobox',{name:'Campaign status'}).click()
  await page.getByRole('option',{name:'Active',exact:true}).click()
  await page.getByRole('button',{name:'Apply filters'}).click()
  await page.waitForURL(url=>url.searchParams.get('status')==='active'&&url.searchParams.get('size')==='100'&&!url.searchParams.has('page'))
  await page.getByRole('link',{name:'10',exact:true}).click()
  await page.getByText('Showing 1 - 10 of 19',{exact:true}).waitFor()
  const pager=page.getByRole('navigation',{name:'Campaigns pages'})
  await pager.getByRole('link',{name:'Next'}).press('Enter')
  await page.getByText('Launch 19',{exact:true}).waitFor()
  assert.equal(await page.getByText('Launch 20',{exact:true}).count(),0)
  assert.equal(new URL(page.url()).searchParams.get('status'),'active')
  await page.getByRole('button',{name:'Edit campaign Launch 19',exact:true}).click()
  assert.equal(await page.getByRole('dialog').getByLabel('Campaign name').inputValue(),'Launch 19')
  await page.keyboard.press('Escape')
})

test('the shared table sorts on the server, keeps keyboard focus and shows its loading, empty and error states',async t=>{
  const page=await signIn(t,platformEmail)
  const path='/w/'+largeWorkspace+'/operations/campaigns'
  await page.goto(path+'?page=2')
  const heading=page.getByRole('columnheader',{name:'Campaign',exact:true})
  assert.equal(await page.getByRole('columnheader',{name:'Schedule'}).getAttribute('aria-sort'),'descending')
  // Before React is ready the link loads a whole new page, which starts without focus.
  await page.waitForFunction(()=>Object.keys(document.querySelector('a[data-keep=sort-name]') ?? {}).some(key=>key.startsWith('__reactProps')))
  await heading.getByRole('link').press('Enter')
  await page.waitForURL(url=>url.search==='?sort=name')
  await page.waitForFunction(()=>document.activeElement?.dataset.keep==='sort-name')
  await heading.getByRole('link').press('Enter')
  await page.waitForURL(url=>url.search==='?sort=-name')
  await page.getByRole('row').nth(1).getByText('Launch 20',{exact:true}).waitFor()
  assert.equal(await heading.getAttribute('aria-sort'),'descending')
  await page.waitForFunction(()=>document.activeElement?.dataset.keep==='sort-name')
  // The pressed button is gone on the last page, so focus moves to the rows.
  await page.getByRole('navigation',{name:'Campaigns pages'}).getByRole('link',{name:'Last'}).press('Enter')
  await page.getByText('Showing 11 - 20 of 20',{exact:true}).waitFor()
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Campaigns table')

  const search=page.getByRole('searchbox',{name:'Campaign name'})
  await search.fill('slow')
  await search.press('Enter')
  await page.getByRole('region',{name:'Campaigns table'}).and(page.locator('[aria-busy=true]')).waitFor()
  assert.equal(await search.inputValue(),'slow')
  await page.getByText('Showing 1 - 10 of 20',{exact:true}).waitFor()
  assert.equal(new URL(page.url()).search,'?sort=-name&q=slow&status=&client=')
  await search.fill('broken')
  await search.press('Enter')
  await page.getByText('Campaigns could not be loaded',{exact:true}).waitFor()
  await page.getByRole('button',{name:'Try again'}).click()
  await page.getByRole('button',{name:'Try again',exact:true}).waitFor()
  await page.getByRole('link',{name:'Clear filters'}).click()
  await page.waitForURL(url=>url.search==='?sort=-name')
  await page.getByText('Launch 20',{exact:true}).waitFor()
  assert.equal(await search.inputValue(),'')
})

test('a second sort before the first rows arrive still gets the keyboard focus back',async t=>{
  const page=await signIn(t,platformEmail)
  const link=page.getByRole('columnheader',{name:'Campaign',exact:true}).getByRole('link'), firstRow=page.getByRole('row').nth(1)
  const focused=()=>page.waitForFunction(()=>document.activeElement?.dataset.keep==='sort-name')
  await page.goto('/w/'+largeWorkspace+'/operations/campaigns?q=slow')
  await page.waitForFunction(()=>Object.keys(document.querySelector('a[data-keep=sort-name]') ?? {}).some(key=>key.startsWith('__reactProps')))
  // The answer to the second press waits until the rows of the first are there.
  const firstRows=Promise.withResolvers()
  await page.route(url=>url.searchParams.get('sort')==='-name',async route=>{ await firstRows.promise; await route.continue() })
  await link.press('Enter')
  await page.waitForURL(url=>url.searchParams.get('sort')==='name')
  await link.press('Enter')
  await firstRow.getByText('Launch 1',{exact:true}).waitFor()
  await focused()
  firstRows.resolve()
  await page.waitForURL(url=>url.searchParams.get('sort')==='-name')
  await firstRow.getByText('Launch 20',{exact:true}).waitFor()
  await focused()
})

test('only the rows of the shared table scroll on a desktop, and only the page scrolls on a phone',async t=>{
  const page=await signIn(t,platformEmail)
  const measure=()=>page.evaluate(()=>{
    const outer=document.querySelector('.workspace-scroll'), rows=document.querySelector('[data-slot=table-container]')
    const top=()=>rows.querySelector('thead').getBoundingClientRect().top, start=top()
    rows.scrollTop=200
    const pager=document.querySelector('nav[aria-label="Campaigns pages"] > div > span').getBoundingClientRect()
    return {page:outer.scrollHeight>outer.clientHeight,rows:rows.scrollTop>0,stuck:top()===start,pager:pager.bottom<=innerHeight,wide:outer.scrollWidth>outer.clientWidth}
  })
  await page.setViewportSize({width:1280,height:640})
  await page.goto('/w/'+largeWorkspace+'/operations/campaigns?size=100')
  await page.getByText('Launch 1',{exact:true}).waitFor()
  assert.deepEqual(await measure(),{page:false,rows:true,stuck:true,pager:true,wide:false})
  for (const viewport of [{width:390,height:780},{width:780,height:390}]) {
    await page.setViewportSize(viewport)
    assert.deepEqual(await measure(),{page:true,rows:false,stuck:true,pager:true,wide:false})
  }
  await page.setViewportSize({width:390,height:780})
  await page.goto('/w/'+largeWorkspace+'/operations/campaigns')
  // The page streams in, so a hidden copy of the row count can still be waiting below it.
  const rowCount=page.getByText('Showing 1 - 10 of 20',{exact:true}).filter({visible:true})
  await rowCount.waitFor()
  assert.ok((await rowCount.boundingBox()).height<30,'the row count stays on one line')
  // A short table keeps its columns and scrolls sideways in its own box, never the page.
  await page.goto('/w/'+largeWorkspace+'/settings/roles')
  const box=page.getByRole('region',{name:'Role hierarchy table'})
  await box.waitFor()
  assert.ok(await box.evaluate(node=>node.scrollWidth>node.clientWidth))
  assert.equal(await page.locator('.workspace-scroll').evaluate(node=>node.scrollWidth-node.clientWidth),0)
})

test('client directory keeps its filters and hides assignment actions on ended clients',async t=>{
  const {rpc}=await demoApi(1), ended='Ended studio '+Date.now()
  const id=await rpc('save_client',{client:null,seen:null,change:{name:ended,group:'ext',status:'ended'}})
  const page=await signIn(t,demoPerson(1),'/w/'+demoWorkspace)
  await page.setViewportSize({width:320,height:740})
  await page.goto('/w/'+demoWorkspace+'/operations/accounts')
  const search=page.getByRole('searchbox',{name:'Client name'}), people=page.getByRole('table',{name:'Assigned people'})
  const openPeople=()=>page.getByRole('navigation',{name:/^Pages about/}).getByRole('link',{name:'People'}).click()
  await search.fill('Harbour')
  await search.press('Enter')
  await page.waitForURL(url=>url.searchParams.get('q')==='Harbour')
  await page.getByRole('link',{name:'Harbour Residences',exact:true}).click()
  await openPeople()
  await people.getByText(demoPerson(9),{exact:true}).waitFor()
  assert.ok(await people.getByRole('button',{name:'Assign',exact:true}).count()>0)
  await page.getByRole('link',{name:'Back to clients'}).click()
  await page.waitForURL(url=>!url.searchParams.has('account'))
  assert.equal(await search.inputValue(),'Harbour')
  await page.getByRole('link',{name:'Clear filters'}).click()
  await page.waitForURL(url=>!url.search)
  await search.fill(ended)
  await search.press('Enter')
  await page.getByRole('row').filter({hasText:ended}).getByText('Ended',{exact:true}).waitFor()
  await page.goto('/w/'+demoWorkspace+'/operations/accounts?account='+id)
  await page.getByRole('button',{name:'Edit client'}).click()
  await page.getByRole('dialog',{name:'Edit client'}).getByRole('combobox',{name:'Status'}).click()
  await page.getByRole('option',{name:'Active',exact:true}).waitFor()
  await page.goto('/w/'+demoWorkspace+'/operations/accounts?tab=people&account='+id)
  await people.getByText(demoPerson(9),{exact:true}).waitFor()
  // The database refuses an assignment on an ended client.
  assert.equal(await people.getByRole('button').count(),0)
})

test('task progress is visible and an empty duration range keeps creation closed',async t=>{
  const page=await signIn(t,platformEmail)
  await page.goto(base+'/operations/tasks?duration=atLeast&unit=hours&minimum=5')
  await page.getByText('No matching tasks',{exact:true}).waitFor()
  assert.equal(await page.getByRole('dialog').count(),0)
  await page.getByRole('link',{name:'Clear filters',exact:true}).click()
  await page.getByRole('table',{name:'Task list'}).waitFor()
  const progress=page.getByRole('region',{name:'Team task progress'})
  await progress.locator('summary').filter({hasText:/\d+ active/}).click()
  await progress.getByLabel('Task status counts and shares').waitFor()
  await progress.getByLabel('Task stages').waitFor()
})

async function checkOverviewSections(page,expected) {
  const sections=page.locator('[data-dashboard-section]')
  await sections.first().waitFor()
  await page.waitForFunction(count=>document.querySelectorAll("[data-dashboard-section]").length===count,expected.length)
  assert.deepEqual((await sections.evaluateAll(nodes=>nodes.map(node=>node.dataset.dashboardSection))).sort(),[...expected].sort())
  const trigger=page.getByRole('button',{name:'Sections',exact:true})
  if (expected.length<2) {
    assert.equal(await trigger.count(),0)
    return
  }
  for (const [index,section] of [...expected,expected[0],expected.at(-1),expected.at(-1)].entries()) {
    await trigger.click()
    const menu=page.getByRole('menu')
    await menu.waitFor()
    assert.deepEqual((await menu.locator('a').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('href')))).sort(),expected.map(value=>'#dashboard-'+value).sort())
    const item=menu.locator('a[href="#dashboard-'+section+'"]')
    if (index%2) await item.press('Enter')
    else await item.click()
    await menu.waitFor({state:'hidden'})
    await page.waitForURL(url=>url.hash==='#dashboard-'+section)
    await page.locator('#dashboard-'+section+':focus').waitFor()
    // Reports that are still arriving push the section away for a frame before it is brought back.
    await page.waitForFunction(id=>{const rect=document.getElementById(id).getBoundingClientRect();return rect.top<innerHeight && rect.bottom>0},'dashboard-'+section)
  }
}

const overviewOperators=['owner','admin','md','head','manager','lead']
for (const role of roleCases.filter(value=>!['pending','disabled'].includes(value))) {
  test('overview sections respect restricted features for '+role,async t=>{
    const page=await signIn(t,role+'@roles.test')
    await checkOverviewSections(page,overviewOperators.includes(role) ? ['team-totals','assigned-projects'] : ['personal-totals'])
  })
}

test('personal overview can revisit different sections',async t=>{
  const page=await signIn(t,email)
  await checkOverviewSections(page,['listening-activity','personal-totals'])
})

test('overdue work and reviews are current, and only signals follow the dates',async t=>{
  const page=await signIn(t,platformEmail)
  const tasks='/w/'+workspace+'/operations/tasks'
  assert.equal(await page.getByRole('link',{name:'2 tasks overdue'}).getAttribute('href'),'#dashboard-member-progress')
  assert.equal(await page.getByRole('link',{name:'1 waiting for review'}).getAttribute('href'),tasks+'?layout=board')
  const open=page.locator('#dashboard-team-totals').getByRole('link',{name:/^Open tasks/})
  assert.equal(await open.getAttribute('href'),tasks+'?state=open')
  assert.match(await open.innerText(),/3[\s\S]*From any month/)
  const own=await signIn(t,email)
  await own.locator('#dashboard-personal-totals').waitFor()
  // Only one section here has dates, so the menu of the page is enough.
  assert.equal(await own.getByRole('button',{name:/^Dates: This month/}).count(),1)
  assert.equal(await own.locator('[data-dashboard-section]').getByRole('button',{name:/dates$/}).count(),0)
})

test('full management overview visits every section and revisits selections',async t=>{
  const page=await signIn(t,platformEmail)
  await checkOverviewSections(page,['member-progress','team-totals','team-performance','task-analytics','client-accounts','assigned-projects','listening-analytics'])
})

test('advisor settings save per workspace and reopen from the keyboard',async t=>{
  const page=await signIn(t,platformEmail)
  const ask=page.getByRole('button',{name:'Ask advisor'})
  const toggle=page.getByRole('dialog',{name:'Management advisor'}).getByRole('button',{name:'Advisor settings'})
  await ask.press('Enter')
  await toggle.press('Enter')
  const prompt=page.getByLabel('System prompt')
  const criteria=page.getByLabel('Decision criteria')
  await prompt.fill('Prefer one clear action per risk.')
  await criteria.fill('Resolve blocked reviews first.')
  await page.getByRole('button',{name:'Save instructions'}).click()
  await page.getByText('Instructions saved for this workspace.').waitFor()
  await page.reload()
  await ask.press('Enter')
  await toggle.press('Enter')
  await prompt.waitFor()
  assert.equal(await prompt.inputValue(),'Prefer one clear action per risk.')
  assert.equal(await criteria.inputValue(),'Resolve blocked reviews first.')
  await toggle.press('Space')
  assert.equal(await toggle.getAttribute('aria-expanded'),'false')
})

async function choose(scope, label, option) {
  const page=scope.page?.() ?? scope
  await scope.getByRole('combobox',{name:label,exact:true}).click()
  await page.getByRole('option',{name:option,exact:true}).click()
}

async function addTeam(page, name, place) {
  await page.getByLabel('Team name',{exact:true}).fill(name)
  if (place) await choose(page,'Place',place)
  await page.getByRole('button',{name:'Add team',exact:true}).click()
  await page.getByRole('list',{name:'Teams'}).getByText(name,{exact:true}).waitFor()
}

function sidebarSection(page, name) {
  return page.getByRole('navigation',{name:'Workspace navigation'}).getByRole('button',{name,exact:true})
}

for (const [account, title] of [['member', 'Today'], ['manager', 'Today'], ['analyst', 'Today'], ['admin', 'Today'], ['owner', 'Page unavailable']]) {
  test('CRM workspace access and preview for ' + account, async t => {
    const page = await signIn(t, account + '@roles.test')
    const result = await page.request.get('/api/search', {params:{workspace,q:'CRM',kind:'feature'}})
    assert.equal(result.status(), 200)
    const matches = (await result.json()).results.filter(row => row.id === 'crm')
    assert.equal(matches.length, account === 'owner' ? 0 : 1)
    const link = page.getByRole('link', { name: title, exact: true })
    if (account === 'owner') {
      assert.equal(await page.locator('nav a[href*="/crm/"]').count(), 0)
      await page.goto(base + '/crm')
    } else {
      await sidebarSection(page,'Sales').click()
      await link.click()
    }
    await page.getByRole('heading', { name: title, exact: true, level: 1 }).waitFor()
    if (!['member', 'manager'].includes(account)) return
    if (output) await mkdir(output, { recursive: true })
    await page.getByText('No leads yet',{exact:true}).waitFor()
    const drawer = page.getByRole('button',{name: account === 'member' ? 'Targets and tasks' : 'Team and targets'})
    const panel = page.getByRole('dialog')
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme })
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: width === 1440 ? 960 : 844 })
        await page.evaluate(() => document.fonts.ready)
        if (output) await page.screenshot({path:resolve(output, 'crm-'+account+'-'+colorScheme+'-'+width+'.png'), animations:'disabled'})
        await drawer.press('Enter')
        await panel.waitFor()
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
        await page.keyboard.press('Escape')
        await panel.waitFor({state:'hidden'})
        assert.equal(await drawer.evaluate(node => node === document.activeElement),true)
      }
    }
    await page.goto('/w/'+largeWorkspace+'/crm')
    await page.getByRole('heading', {name:'Page unavailable'}).waitFor()
  })
}

test('CRM workspace lookup failure leaves the portal usable and hides the preview', async t => {
  const page = await signIn(t, 'viewer@roles.test')
  assert.equal(await page.locator('nav a[href*="/crm/"]').count(), 0)
  await page.goto(base + '/crm')
  await page.getByText('CRM access could not be loaded').waitFor()
  await page.getByText(/missing an update this page needs.*Error code PGRST205/).waitFor()
  await page.getByRole('button',{name:'Try again'}).waitFor()
  await page.goto(base + '/operations/projects')
  await page.getByText('Launch project', { exact: true }).waitFor()
})

test('CRM workspace role builder previews permissions and saves an aggregate role', async t => {
  const page = await signIn(t, 'admin@roles.test')
  await page.goto(base + '/crm')
  await sidebarSection(page,'Manage').click()
  await page.getByRole('link',{name:'People and roles',exact:true}).click()
  await page.getByRole('link',{name:'CRM access',exact:true}).click()
  await page.getByRole('heading',{name:'CRM access',exact:true}).waitFor()
  await page.getByRole('link',{name:'CRM roles',exact:true}).click()
  await choose(page,'Start from','Copy Sales')
  assert.ok(await page.getByLabel('Open WhatsApp').isChecked())
  await page.getByLabel('View contact details').uncheck()
  assert.ok(await page.getByLabel('Open WhatsApp').isDisabled())
  await choose(page,'Start from','Copy Marketing')
  await page.getByLabel('Role name',{exact:true}).fill('Campaign analyst')
  assert.ok(await page.getByLabel('View aggregate reports').isChecked())
  assert.equal(await page.getByLabel('Export records').count(),0)
  assert.equal(await page.getByLabel('Manage integrations').count(),0)
  for (const width of [1440,390,320]) {
    await page.setViewportSize({width,height:960})
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),false)
    if (output) {
      await mkdir(output,{recursive:true})
      await page.screenshot({path:resolve(output,'roles-'+width+'.png'),animations:'disabled',fullPage:true})
    }
  }
  await page.getByRole('button',{name:'Create role',exact:true}).click()
  await page.getByText('Saved to this workspace.').waitFor()
  await choose(page,'Start from','Edit Campaign analyst')
  assert.equal(await page.getByLabel('Role name',{exact:true}).inputValue(),'Campaign analyst')
})

test('CRM workspace saved lead links recheck access for each viewer', async t => {
  const page = await signIn(t,'member@roles.test')
  await page.goto(base + '/crm?lead=' + workspace)
  await page.getByRole('dialog').getByText('010-000').waitFor()
  // A lead that moved away leaves the list in place and says so.
  await page.goto(base + '/crm?lead=' + largeWorkspace)
  await page.getByText('This lead was moved or deleted',{exact:false}).waitFor()
  assert.equal(await page.getByRole('dialog').count(),0)
  const reports = await signIn(t,'analyst@roles.test')
  await reports.goto(base + '/crm?lead=' + workspace)
  await reports.getByRole('heading',{name:'Page unavailable'}).waitFor()
  assert.equal(await reports.getByText('010-000').count(),0)
})

test('CRM workspace admin completes a manual lead journey in PostgreSQL',async t=>{
  const page=await signIn(t,'admin@roles.test')
  await page.goto(base+'/crm')
  await page.getByRole('button',{name:'New lead'}).click()
  const panel=page.getByRole('dialog')
  await panel.getByLabel('Full Name').fill('Test contact')
  await panel.getByLabel('Mobile Number').fill('+201000000000')
  await panel.getByLabel('Interested in').fill('Service inquiry')
  await panel.getByRole('button',{name:'Create lead'}).click()
  await panel.getByRole('heading',{name:'Test contact'}).waitFor()
  assert.equal(await panel.getByRole('link',{name:'Call'}).getAttribute('href'),'tel:+201000000000')
  await choose(panel,'Result','Connected')
  await panel.getByLabel(/^Date and time/).fill('2028-05-06T11:30')
  await panel.getByRole('button',{name:'Save call'}).click()
  await panel.getByText('Call: Connected',{exact:true}).waitFor()
  await panel.getByRole('tab',{name:/^Tasks/}).click()
  await panel.getByRole('button',{name:'Complete',exact:true}).waitFor()
  await panel.getByRole('tab',{name:'Details'}).click()
  await panel.getByRole('button',{name:'Qualify lead'}).click()
  await panel.getByRole('button',{name:'Qualify lead'}).waitFor({state:'detached'})
  await panel.getByRole('tab',{name:/^Deals/}).click()
  await panel.getByRole('button',{name:'New deal'}).click()
  const deal=panel.getByRole('form',{name:'New deal'})
  assert.equal(await deal.getByLabel('Deal name').inputValue(),'Service inquiry')
  await choose(deal,'Stage','Closed Won')
  await deal.getByLabel('Amount').fill('1500')
  await deal.getByRole('button',{name:'Mark won'}).click()
  await panel.getByRole('list',{name:'Deals',exact:true}).getByText('EGP 1,500',{exact:true}).waitFor()
  await panel.getByRole('tab',{name:'Activity'}).click()
  await panel.getByText('Deal won',{exact:true}).waitFor()
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'hidden'})
  await page.getByRole('link',{name:'Customers',exact:true}).click()
  await page.getByText('Test contact',{exact:true}).click()
  await panel.getByRole('tab',{name:'Details'}).click()
  await panel.getByText('Customer since',{exact:true}).waitFor()
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'hidden'})
  for(const scheme of ['light','dark']) for(const width of [1440,390,320]) {
    await page.emulateMedia({colorScheme:scheme})
    await page.setViewportSize({width,height:900})
    for (const [view,slug,name] of [['Today','today','Today'],['Workflow','fields','Profile fields']]) {
      await page.goto(base+'/crm/'+slug)
      await page.getByRole('heading',{level:1,name,exact:true}).waitFor()
      await page.evaluate(()=>document.fonts.ready)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      if(output) await page.screenshot({path:resolve(output,'journey-'+view+'-'+scheme+'-'+width+'.png')})
    }
  }
})

test('CRM Phase 06 links a call to one appointment, feedback, reports and automation',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const button=name=>page.getByRole('button',{name,exact:true})
  const panel=page.getByRole('dialog')
  const check=async name=>{
    for(const [width,colorScheme] of [[320,'dark'],[1440,'light']]) {
      await page.setViewportSize({width,height:900})
      await page.emulateMedia({colorScheme})
      await page.evaluate(()=>document.fonts.ready)
      if(output) await page.screenshot({path:resolve(output,'phase6-'+name+'-'+width+'.png')})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,name)
    }
  }
  await page.goto(base+'/crm/today')
  await button('New lead').click()
  await panel.getByLabel('Full Name').fill('Visit example')
  await panel.getByLabel('Mobile Number').fill('+12025550167')
  await panel.getByLabel('Interested in').fill('Consultation')
  await button('Create lead').click()
  await choose(panel,'Result','Meeting scheduled')
  await panel.getByLabel(/^Meeting time/).fill('2026-01-20T14:00')
  await panel.getByLabel(/^End time/).fill('2026-01-20T15:00')
  await panel.getByLabel('Location').fill('Main office')
  assert.match(await panel.getByRole('combobox',{name:'Stage',exact:true}).innerText(),/Meeting/)
  // The assistant test below needs a lead that is not qualified yet.
  await choose(panel,'Stage',/^Keep /)
  await button('Save call').click()
  await panel.getByText('Call: Meeting scheduled',{exact:true}).waitFor()
  await panel.getByRole('tab',{name:/^Tasks/}).click()
  await panel.getByLabel('Who attended').waitFor()
  await page.goto(base+'/crm/calendar')
  await button('Next month').click()
  await page.waitForURL(/month=/)
  await page.goto(base+'/crm/calendar?month=2026-01')
  await button('Whole month').click()
  const visit=page.getByRole('region',{name:'Agenda'}).getByRole('button',{name:/Visit example.*Consultation/})
  await visit.first().waitFor()
  assert.equal(await visit.count(),1)
  await check('calendar')
  await visit.click()
  await panel.getByLabel('Who attended').fill('Visitor and sales agent')
  await button('Attended').click()
  await button('Save feedback').click()
  await panel.getByRole('alert').filter({hasText:'Fill in this field.'}).first().waitFor()
  await panel.getByLabel('Summary').fill('Requested a call')
  await button('Save draft').click()
  await panel.getByText(/draft saved/).waitFor()
  await page.goto(base+'/crm/today')
  await page.getByRole('button',{name:/^View/}).click()
  await page.getByRole('menuitem',{name:/^feedback\s*1$/i}).click()
  await check('today')
  await page.getByRole('article',{name:'Visit example'}).getByText('Feedback due').waitFor()
  await page.getByRole('link',{name:'Visit example',exact:true}).click()
  assert.equal(await panel.getByLabel('Summary').inputValue(),'Requested a call')
  await button('Save feedback').click()
  await panel.getByText('Submitted feedback').waitFor()
  await page.goto(base+'/crm/reports')
  // A choice made before React attaches is lost, which happens on a busy machine.
  for (let attempt=0;attempt<20 && !page.url().includes('by=source');attempt++) {
    await choose(page,'Break down by','Source')
    await page.waitForURL(/by=source/,{timeout:1500}).catch(()=>{})
  }
  await page.getByRole('table',{name:'Results by source'}).waitFor()
  await check('reports')
  await page.goto(base+'/crm/reports?by=source&period=2026-01-01..2026-01-31')
  await page.getByText(/1 Jan 2026 – 31 Jan 2026\. /).waitFor()
  const meetings=page.locator('section').filter({has:page.getByRole('heading',{name:'Meetings',exact:true})}).last().locator('dd')
  assert.deepEqual(await meetings.allTextContents(),['1','0','0','0','0','0'])
  const file=page.waitForEvent('download')
  await button('Export CSV').click()
  assert.equal((await file).suggestedFilename(),'sales-source.csv')
  await page.goto(base+'/crm/leads')
  await page.getByRole('searchbox').fill('Visit example')
  await page.getByRole('searchbox').press('Enter')
  await page.waitForURL(/q=Visit/)
  const inquiries=page.waitForEvent('download')
  await button('Export 1 inquiry').click()
  const exported=await (await inquiries).createReadStream()
  let csv=''
  for await (const part of exported) csv+=part.toString()
  assert.match(csv,/Visit example/)
  assert.doesNotMatch(csv,/Test contact|Requested a call/)
  await page.goto(base+'/crm/automation')
  await page.getByLabel('Enable sequence').check()
  await button('Preview sequence').click()
  await page.getByRole('heading',{name:'Sequence preview'}).waitFor()
  await check('automation')
  await button('Save sequence').click()
  await page.getByText('Sequence enabled.').waitFor()
  await page.reload()
  assert.equal(await page.getByLabel('Enable sequence').isChecked(),true)
})

test('CRM Phase 07 reviews all tools without live providers or automatic actions',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const button=name=>page.getByRole('button',{name,exact:true})
  await page.goto(base+'/crm/assistant')
  await page.getByText(/assistant is off for this workspace/).waitFor()
  await page.goto(base+'/crm/ai-settings')
  // Without a key in Integrations the AI provider cannot be chosen, and the page says who can add one.
  await page.getByText('No provider is set up. Ask a workspace admin to save an API key in Integrations.').waitFor()
  await page.getByRole('combobox',{name:'Processing'}).click()
  assert.equal(await page.getByRole('option',{name:/^AI provider/}).getAttribute('aria-disabled'),'true')
  await page.keyboard.press('Escape')
  await choose(page,'Processing','Rules only')
  await button('Save AI settings').click()
  await page.getByText('Saved.',{exact:true}).waitFor()
  await page.getByRole('link',{name:'Open assistant'}).click()
  await page.getByLabel('Search in English or Arabic').fill('عملاء اليوم')
  await button('Preview filters').click()
  await page.getByRole('heading',{name:'Review filters'}).waitFor()
  assert.equal(await page.getByRole('combobox',{name:'Received',exact:true}).innerText(),'Today')
  await button('Apply filters').click()
  await page.getByRole('heading',{name:/matching inquiries/}).waitFor()
  for (const [feature,name] of Object.entries({summary:'Lead summary',qualification:'Qualification review',next:'Next action',draft:'Reply draft',
    duplicates:'Possible duplicates',manager:'Team workload',campaign:'Campaign insights'})) {
    await choose(page,'Assistant tool',name)
    if (feature==='summary') await choose(page,'Inquiry','Visit example · Consultation')
    await button('Get suggestion').click()
    await page.getByRole('heading',{name:'Supporting records'}).waitFor()
    assert.equal(await button('Confirm qualification').count(),0)
    if (feature==='draft') {
      await page.getByLabel('Review and edit').fill('Draft only')
      await page.evaluate(()=>{
        Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
          writeText:async text=>{document.body.dataset.copied=text},
        }})
      })
      const before=page.context().pages().length
      await button('Copy draft').click()
      await page.locator('[data-sonner-toast]').getByText('Copied. Nothing was sent.').waitFor()
      assert.equal(await page.locator('body').getAttribute('data-copied'),'Draft only')
      assert.equal(page.context().pages().length,before)
      await page.evaluate(()=>{delete navigator.clipboard;delete document.body.dataset.copied})
    }
    await button(feature==='draft'?'Mark reviewed':'Dismiss').click()
    await page.getByText(feature==='draft'?'Review recorded.':'Suggestion dismissed.').waitFor()
  }
  for (const slug of ['ai-settings','assistant','sources','social']) {
    await page.setViewportSize({width:390,height:900})
    await page.goto(base+'/crm/'+slug)
    if (slug==='social') {
      await page.locator('summary:visible').filter({hasText:'Connect a Facebook Page'}).click()
      await page.getByRole('checkbox',{name:'Send conversion events to Meta'}).check()
      await page.getByRole('textbox',{name:'Dataset ID',exact:true}).waitFor()
      await page.getByRole('textbox',{name:'Instagram professional account ID'}).fill('123456')
      for (const title of ['a WhatsApp number','Google Ads','TikTok']) {
        await page.locator('summary:visible').filter({hasText:'Connect '+title}).click()
      }
      await page.getByRole('textbox',{name:'Phone number ID',exact:true}).fill('7001')
      await page.getByRole('combobox',{name:'Associated Facebook Page'}).waitFor()
      await page.locator('code:visible').filter({hasText:'/api/crm/social/google'}).waitFor()
    }
    await page.evaluate(()=>document.fonts.ready)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,slug)
    if (output) await page.screenshot({path:resolve(output,'phase7-'+slug+'.png'),fullPage:true})
  }
})

test('CRM teams sit under each other, and the access page of a person uses them',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const home='/w/'+groupWorkspace
  await page.goto(home+'/settings/team')
  await page.getByRole('link',{name:'Teams',exact:true}).first().click()
  await page.getByRole('heading',{name:'Teams',exact:true}).waitFor()
  await addTeam(page,'Sales floor')
  await addTeam(page,'East','Under Sales floor')
  await addTeam(page,'East A','Under East')
  await page.getByLabel('Team name',{exact:true}).fill('EAST')
  await page.getByRole('button',{name:'Add team',exact:true}).click()
  await page.getByRole('alert').filter({hasText:'A team already uses this name.'}).first().waitFor()
  // A team cannot move under itself or under a team below it.
  await page.getByRole('combobox',{name:'Place of East',exact:true}).click()
  await page.getByRole('option',{name:'Top level',exact:true}).waitFor()
  assert.deepEqual(await page.getByRole('option').allInnerTexts(),['Top level','Under General','Under Sales floor'])
  await page.keyboard.press('Escape')
  await page.getByRole('button',{name:'Remove team Sales floor'}).click()
  const dialog=page.getByRole('alertdialog',{name:'Remove team'})
  await dialog.getByRole('button',{name:'Remove team'}).click()
  await dialog.getByText('This team is still in use.',{exact:false}).waitFor()
  await dialog.getByRole('button',{name:'Cancel'}).click()
  await choose(page,'Place of East A','Under General')
  await page.getByRole('button',{name:'Move East A'}).click()
  await page.getByRole('combobox',{name:'Place of East A',exact:true}).filter({hasText:'Under General'}).waitFor()
  await page.getByRole('button',{name:'Remove team East A'}).click()
  await dialog.getByRole('button',{name:'Remove team'}).click()
  await page.getByRole('list',{name:'Teams'}).getByText('East A',{exact:true}).waitFor({state:'detached'})
  assert.equal(await page.getByRole('button',{name:'Remove team General'}).count(),0)

  // A renamed team keeps its place, and the teams below it show the new name. General keeps its name.
  assert.equal(await page.getByRole('button',{name:'Rename team General'}).count(),0)
  await page.getByRole('button',{name:'Rename team Sales floor'}).click()
  const rename=page.getByRole('dialog',{name:'Rename team'})
  await rename.getByLabel('New name',{exact:true}).fill('east')
  await rename.getByRole('button',{name:'Save name'}).click()
  await rename.getByRole('alert').filter({hasText:'A team already uses this name.'}).waitFor()
  assert.equal(await rename.getByLabel('New name',{exact:true}).inputValue(),'east')
  await rename.getByLabel('New name',{exact:true}).fill('Cairo')
  await rename.getByRole('button',{name:'Save name'}).click()
  await rename.waitFor({state:'detached'})
  await page.getByRole('list',{name:'Teams'}).getByText('Cairo',{exact:true}).waitFor()
  await page.getByRole('combobox',{name:'Place of East',exact:true}).filter({hasText:'Under Cairo'}).waitFor()

  await page.goto(home+'/settings/team')
  await page.getByRole('link',{name:/^(CRM: .+|Assign CRM access) for Test administrator$/}).click()
  const access=page.getByRole('region',{name:'CRM role and teams'})
  await access.waitFor()
  assert.equal(await page.evaluate(()=>{ const frame=document.querySelector('.portal-shell'); return frame.scrollHeight-frame.clientHeight }),0,'the app frame never scrolls')
  await choose(page,'CRM role','Sales')
  await access.getByRole('checkbox',{name:'East',exact:true}).check()
  await access.getByRole('button',{name:'Save CRM access'}).click()
  const saved=page.locator('[data-sonner-toast][data-type="success"]').filter({hasText:'Saved to this workspace.'})
  await saved.waitFor()
  await saved.getByRole('button',{name:'Dismiss notification'}).click()
  await saved.waitFor({state:'hidden'})
  for (const width of [390,320]) {
    await page.setViewportSize({width,height:850})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  }
  if (output) await access.screenshot({path:resolve(output,'phase1-access.png')})

  // A lead can be added without a number. The row offers to add it, and Arabic digits are saved like any other number.
  await page.setViewportSize({width:1440,height:900})
  const own=page.url(), leads=home+'/crm/leads?q=Walk-in', panel=page.getByRole('dialog'), row=page.getByRole('article',{name:'Walk-in company'})
  await page.goto(leads)
  await page.getByRole('button',{name:'New lead',exact:true}).click()
  await panel.getByLabel('Full Name').fill('Walk-in company')
  await panel.getByLabel('Interested in').fill('Office')
  await panel.getByRole('button',{name:'Create lead'}).click()
  await panel.getByRole('form',{name:'Log activity'}).waitFor()
  await page.goto(leads)
  assert.equal(await row.getByRole('button',{name:/^Log a/}).count(),0)
  await row.getByRole('button',{name:'Add a phone number for Walk-in company'}).click()
  await panel.getByLabel('Mobile Number').fill('٠١٠١٢٣٤٥٦٧٨')
  await panel.getByRole('button',{name:'Save details'}).click()
  await panel.getByText('+201012345678',{exact:true}).first().waitFor()

  // When the owner changes team, the page asks whether their open leads go along.
  const team=async(from,to,move)=>{
    await page.goto(own)
    await access.getByRole('checkbox',{name:from,exact:true}).uncheck()
    await access.getByRole('checkbox',{name:to,exact:true}).check()
    const question=access.getByRole('checkbox',{name:new RegExp('^Move their open leads to '+to+' too')})
    assert.ok(await question.isChecked())
    if (!move) await question.uncheck()
    await access.getByRole('button',{name:'Save CRM access'}).click()
    await saved.waitFor()
    await page.goto(leads)
    await row.getByText('· General',{exact:false}).waitFor()
  }
  await team('East','General',true)
  await team('General','East',false)
  await page.setViewportSize({width:320,height:850})
  await page.goto(home+'/settings/roles')
  const roles=page.getByRole('region',{name:'CRM roles'})
  await page.setViewportSize({width:360,height:850})
  const builder=roles.locator('summary').filter({hasText:'CRM role builder'})
  await builder.locator('[data-slot="disclosure-chevron"]').waitFor()
  await builder.press('Enter')
  await roles.getByText('1 assigned',{exact:true}).waitFor()
  assert.equal(await roles.evaluate(el=>el.scrollWidth>el.clientWidth),false)
  if (output) await roles.screenshot({path:resolve(output,'phase8-role-actions.png')})
  await page.goto(home+'/settings/team')
  const link=page.getByRole('link',{name:'CRM: Sales for Test administrator',exact:true})
  assert.equal(await link.getAttribute('title'),'All leads in this workspace')
  await page.goto(home+'/crm/history')
  // Next.js can hold a second, hidden copy of the page outside this area while it loads.
  const history=page.getByLabel('Workspace content')
  await history.getByText('East A under East → East A under General',{exact:true}).waitFor()
  await history.getByText('Sales floor, top level → Cairo, top level',{exact:true}).waitFor()
  await history.getByText('No role · No team → Sales · East',{exact:true}).waitFor()
})

test('CRM workspace publishes fields, keeps operational assignments and moves a lead by keyboard',async t=>{
  const page=await signIn(t,'admin@roles.test')
  await page.goto(base+'/crm')
  const button=name=>page.getByRole('button',{name,exact:true})
  await sidebarSection(page,'Manage').click()
  await page.getByRole('link',{name:'People and roles',exact:true}).click()
  await addTeam(page,'East')
  await addTeam(page,'North')
  await page.getByRole('link',{name:'CRM access',exact:true}).click()
  await choose(page,'CRM role','Sales')
  for (const name of ['East','North']) await page.getByRole('checkbox',{name,exact:true}).check()
  await button('Save CRM access').click()
  await page.getByText('Saved to this workspace.').first().waitFor()
  await page.getByRole('link',{name:'Rules',exact:true}).click()
  await page.getByRole('link',{name:'Profile fields',exact:true}).click()
  await button('Add section').click()
  await page.getByLabel('Section 3 name').fill('Needs')
  await page.getByLabel('Label',{exact:true}).fill('Budget')
  await choose(page,'Field type','Number')
  await page.getByLabel('Required',{exact:true}).check()
  await button('Preview as sales agent').click()
  await page.getByLabel(/Budget/).waitFor()
  await button('Publish changes').click()
  await page.getByText('Workflow published.').waitFor()
  await sidebarSection(page,'Sales').click()
  await page.getByRole('link',{name:'Today',exact:true}).click()
  await button('New lead').click()
  const panel=page.getByRole('dialog')
  await panel.getByLabel('Full Name').fill('Second test')
  await panel.getByLabel('Mobile Number').fill('+201000000001')
  await panel.getByLabel('Interested in').fill('New inquiry')
  await panel.getByRole('button',{name:'Create lead'}).click()
  await panel.getByRole('heading',{name:'Second test'}).waitFor()
  await panel.getByRole('tab',{name:'Details'}).click()
  assert.equal(await panel.getByRole('button',{name:'Qualify lead'}).isDisabled(),true)
  await panel.getByRole('button',{name:'Edit details'}).click()
  await panel.getByLabel(/Budget/).fill('1200')
  await panel.getByRole('button',{name:'Save details'}).click()
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.innerText==='Qualify lead' && !b.matches(':disabled')))
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'hidden'})
  await page.getByRole('link',{name:'Leads',exact:true}).click()
  await page.getByRole('link',{name:'Board',exact:true}).click()
  // Today has the same stage button, so wait until the board has replaced it.
  await page.getByRole('region',{name:'Pipeline stages'}).waitFor()
  if (output) {
    await page.mouse.move(1,1)
    await page.locator('[data-sonner-toast]').first().waitFor({state:'detached'})
    for (const [width,colorScheme] of [[390,'light'],[1440,'dark']]) {
      await page.setViewportSize({width,height:900})
      await page.emulateMedia({colorScheme})
      await page.locator('#workspace-main').screenshot({path:resolve(output,'pipeline-'+width+'.png')})
    }
  }
  await page.getByRole('button',{name:'Fresh Lead. Change stage for Second test'}).press('Enter')
  await page.getByRole('menuitem',{name:'Follow Up',exact:true}).press('Enter')
  await page.locator('section').filter({has:page.getByRole('heading',{name:/Follow Up · 1/})}).last().waitFor()
  await page.getByRole('searchbox').fill('Second test')
  await page.getByRole('searchbox').press('Enter')
  await page.waitForURL(/q=Second/)
  await page.getByText('Second test',{exact:true}).click()
  await panel.getByRole('tab',{name:'Details'}).click()
  await panel.getByRole('definition').filter({hasText:'1200'}).waitFor()
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'hidden'})
  assert.equal(await page.getByRole('searchbox').inputValue(),'Second test')
})


test('CRM workspace sidebar pages open directly with the active link and correct permissions',async t=>{
  const admin=await signIn(t,'admin@roles.test')
  const nav=admin.getByRole('navigation',{name:'Workspace navigation'})
  await nav.getByText('CRM',{exact:true}).waitFor()
  await nav.getByText('Manage',{exact:true}).waitFor()
  const links=await nav.locator('a[href*="/crm/"]').evaluateAll(nodes=>nodes.map(a=>[a.href,a.getAttribute('aria-label')]))
  assert.equal(links.length,14)
  let opened=0
  for (const [url,name] of links) {
    await admin.goto(url)
    await admin.getByRole('heading',{level:1}).waitFor()
    // An entry for several pages opens the first one, and the others are tabs on it.
    const tabs=admin.getByRole('navigation',{name,exact:true}).getByRole('link')
    const pages=await tabs.count() ? await tabs.evaluateAll(nodes=>nodes.map(a=>[a.href,a.textContent])) : [[url,name]]
    for (const [address,title] of pages) {
      if (address!==url) await admin.goto(address)
      await admin.getByRole('heading',{name:title,exact:true,level:1}).waitFor()
      if (pages.length>1) assert.deepEqual(await tabs.evaluateAll(nodes=>nodes.filter(a=>a.getAttribute('aria-current')==='page').map(a=>a.textContent)),[title])
      assert.equal(await nav.getByRole('link',{name,exact:true}).getAttribute('aria-current'),'page')
      assert.equal(await nav.locator('[aria-expanded=true]').count(),1)
      opened++
    }
  }
  assert.equal(opened,27)
  const agent=await signIn(t,'member@roles.test')
  assert.equal(await agent.locator('nav a[href$="/crm/roles"]').count(),0)
  for (const slug of ['roles','access','fields','automation','deleted','needs-review']) {
    await agent.goto(base+'/crm/'+slug)
    await agent.getByRole('heading',{name:'Page unavailable'}).waitFor()
  }
})

test('CRM sidebar keeps one group open with keyboard, icon rail and mobile navigation',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const nav=page.getByRole('navigation',{name:'Workspace navigation'})
  const sales=sidebarSection(page,'Sales')
  const manage=sidebarSection(page,'Manage')
  await sales.waitFor()
  assert.equal(await nav.locator('a[href*="/crm/"]:visible').count(),0)
  await sales.press('Enter')
  await nav.getByRole('link',{name:'Today',exact:true}).waitFor()
  await manage.press('Space')
  assert.equal(await sales.getAttribute('aria-expanded'),'false')
  await nav.getByRole('link',{name:'Channels',exact:true}).waitFor()
  await page.getByRole('button',{name:'Close workspace navigation'}).click()
  assert.equal(await nav.locator('a[href*="/crm/"]:visible').count(),0)
  await sales.press('Enter')
  await page.getByRole('menu',{name:'Sales'}).getByRole('menuitem',{name:'Leads',exact:true}).press('Enter')
  await page.waitForURL(base+'/crm/leads')
  await page.setViewportSize({width:320,height:650})
  await nav.waitFor({state:'hidden'})
  await page.getByRole('button',{name:'Open workspace navigation'}).click()
  await nav.getByRole('link',{name:'Leads',exact:true}).waitFor()
  await manage.click()
  await nav.getByRole('link',{name:'Channels',exact:true}).click()
  await nav.waitFor({state:'hidden'})
  await page.waitForURL(base+'/crm/sources')
  await page.getByRole('navigation',{name:'Channels'}).getByRole('link',{name:'WhatsApp tracking'}).click()
  await page.waitForURL(base+'/crm/whatsapp')
  // The last of eight tabs is in view on a phone, and the page itself stays as wide as the screen.
  await page.goto(base+'/crm/ai-settings')
  await page.waitForFunction(()=>{
    const tab=document.querySelector('nav[aria-label="Rules"] [aria-current="page"]')?.getBoundingClientRect()
    return tab && tab.left>=0 && tab.right<=innerWidth+1
  })
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
})

test('whoever has only the CRM signs in to the CRM and sees nothing of the portal',async t=>{
  const owner=await demoApi(1), member=demoId('person',1,10), home='/w/'+demoWorkspace
  const sections=overrides=>owner.rpc('save_staff_section_access',{member,overrides,levels:{}})
  t.after(()=>sections({time:false}))
  await sections(Object.fromEntries(['portfolio','listening','reports','projects','tasks','campaigns','time','accounts','assets','integrations','team','staff'].map(name=>[name,false])))
  const page=await signIn(t,demoPerson(10),home+'/crm/today')
  const nav=page.getByRole('navigation',{name:'Workspace navigation'})
  await nav.getByRole('link',{name:'Leads',exact:true}).waitFor()
  assert.equal(await nav.locator('a:not([href*="/crm/"])').count(),0)
  await page.getByRole('link',{name:'Marketing Portal overview'}).click()
  await page.getByRole('heading',{name:'Today',exact:true,level:1}).waitFor()
  await page.goto('/crm')
  await page.waitForURL(home+'/crm/today')
  // One open section brings the Overview back, and the short address still leads to the CRM.
  await sections({time:false})
  await page.goto(home)
  await nav.getByRole('link',{name:'Overview',exact:true}).waitFor()
  await page.goto('/crm')
  await page.waitForURL(home+'/crm/today')
})

test('CRM workspace call deadlines and meeting feedback persist independently on mobile',async t=>{
  const page=await signIn(t,'admin@roles.test')
  await page.setViewportSize({width:320,height:844})
  const publish=async()=>{
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    await page.getByRole('button',{name:'Publish changes'}).click()
    await page.getByText('Workflow published.').waitFor()
  }
  await page.goto(base+'/crm/call-settings')
  const attempt=page.getByRole('spinbutton',{name:'First attempt (minutes)'})
  await attempt.fill('20')
  await publish()
  await page.goto(base+'/crm/meeting-feedback')
  const questions=page.getByRole('textbox',{name:'Required questions, one per line'})
  await questions.fill('Who attended?\nWhat is the next step?')
  await publish()
  await page.reload()
  assert.equal(await questions.inputValue(),'Who attended?\nWhat is the next step?')
  await page.goto(base+'/crm/call-settings')
  assert.equal(await attempt.inputValue(),'20')
})

test('CRM workspace imports simulated records, holds matches and offers sales roles',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const button=name=>page.getByRole('button',{name,exact:true})
  await page.goto(base+'/crm/access')
  await page.getByRole('combobox',{name:'CRM role'}).click()
  for (const name of ['Telesales','Sales','Team Leader','Manager']) await page.getByRole('option',{name,exact:true}).waitFor()
  await page.goto(base+'/crm/imports')
  await page.getByLabel('Source system').fill('Old CRM')
  assert.equal(await button('Read-only API').count(),0,'this server has no connection')
  await page.getByLabel('Source account').fill('Main')
  await page.getByLabel('CSV or Excel workbook').setInputFiles({name:'first.csv',mimeType:'text/csv',buffer:Buffer.from([
    'ref,recordType,name,phone,interest,campaign,platform,platformAccount,form,submission,received,optOut,Assigned To',
    'L-01,lead,Example lead,+12025550101,Test drive,Spring,Facebook,Sample ads,Vehicles,F-01,2026-03-10T10:00:00Z,,Left long ago',
    'C-02,customer,Example customer,+12025550102,,,,,Service,,2026-03-19T10:00:00Z,true,'].join('\n'))})
  await button('Map columns').click()
  assert.equal((await page.getByRole('combobox',{name:'Owner · Left long ago'}).innerText()).trim(),'No owner')
  await button('Preview import').click()
  await page.getByText('Import preview',{exact:true}).waitFor()
  await button('Confirm import').click()
  await page.getByText('Batch report',{exact:true}).waitFor()
  assert.equal(await page.getByText('inserted',{exact:true}).count(),2)
  await page.goto(base+'/crm/imports')
  await page.getByLabel('Source system').fill('Website')
  await page.getByLabel('Source account').fill('Sales forms')
  await page.getByLabel('CSV or Excel workbook').setInputFiles({name:'data.csv',mimeType:'text/csv',
    buffer:Buffer.from('ref,name,phone,interest\nA,Repeat,+12025550101,Test drive\nB,Pending,+12025550133,Quotes\nC,Invalid,invalid,Quotes\nD,Same request,+12025550133,quotes\nE,Unclear,+12025550133,')})
  await choose(page,'Import mode','New, route on import')
  await button('Map columns').click()
  await button('Preview import').click()
  await button('Confirm import').click()
  await page.getByText('Batch report',{exact:true}).waitFor()
  assert.equal(await button('Correct and retry').count(),1)
  for (const slug of ['needs-review','imports','batches','routing','matching','sources']) {
    await page.goto(base+'/crm/'+slug)
    await page.getByRole('heading',{level:1}).waitFor()
    for (const [width,colorScheme] of [[1440,'light'],[320,'dark']]) {
      await page.setViewportSize({width,height:900})
      await page.emulateMedia({colorScheme})
      await page.evaluate(()=>document.fonts.ready)
      if (output) await page.screenshot({path:resolve(output,'intake-'+slug+'-'+width+'.png')})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,slug)
    }
  }
  // The old address leads to the same requests. The inquiry with the same interest joined by itself, so only one repeat waits.
  await page.goto(base+'/crm/duplicates')
  await page.waitForURL(base+'/crm/needs-review?by=repeats')
  const queue=page.getByRole('region',{name:'Waiting for a decision'}), waiting=queue.locator('details')
  const unclear=waiting.filter({hasText:'Unclear'})
  await unclear.getByText('The interest is missing, so it may be the same request').waitFor()
  assert.equal(await waiting.count(),1)
  await unclear.locator('summary').press('Enter')
  await unclear.getByText('Same number').waitFor()
  await unclear.getByRole('button',{name:'Join this lead'}).click()
  await page.getByText('Nothing needs a decision').waitFor()
  await page.getByRole('navigation',{name:'Type'}).getByRole('link',{name:/^Assignments/}).click()
  await queue.waitFor()
  const before=await waiting.count()
  const request=waiting.filter({hasText:'Pending, Quotes'})
  await request.locator('summary').click()
  await request.getByRole('combobox',{name:'New owner'}).click()
  await page.getByRole('option',{name:/Test administrator/}).click()
  await request.getByRole('combobox',{name:'Team',exact:true}).click()
  await page.getByRole('option').first().click()
  await request.getByLabel('Decision reason').fill('Handle this demonstration inquiry')
  await request.getByRole('button',{name:'Confirm assignment'}).click()
  await request.waitFor({state:'detached'})
  assert.equal(await waiting.count(),before-1)
  await page.goto(base+'/crm/routing')
  const fallback=page.getByRole('combobox',{name:'Default team'})
  await choose(page,'Default team','General')
  await button('Save routing settings').click()
  await page.getByText('Routing settings saved.').waitFor()
  await page.reload()
  assert.equal((await fallback.innerText()).trim(),'General')
  assert.equal(await page.getByText(/^These settings are not saved yet\./).count(),0)
  assert.equal(await page.request.post('/api/crm/intake',{data:{ref:'ignored'}}).then(r=>r.status()),401)
})

test('CRM workspace social settings and WhatsApp handoff stay inside the active company',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const button=name=>page.getByRole('button',{name,exact:true})
  for (const slug of ['social','whatsapp']) {
    await page.goto(base+'/crm/'+slug)
    await page.getByRole('heading',{level:1}).waitFor()
    for (const [width,colorScheme] of [[1440,'light'],[320,'dark']]) {
      await page.setViewportSize({width,height:900})
      await page.emulateMedia({colorScheme})
      await page.evaluate(()=>document.fonts.ready)
      if(output) await page.screenshot({path:resolve(output,'social-'+slug+'-'+width+'.png')})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,slug)
    }
  }
  await choose(page,'Tracking mode','Require notes and next step')
  await button('Save tracking settings').click()
  await page.getByText('Saved.',{exact:true}).waitFor()
  await page.goto(base+'/crm/alerts')
  await page.waitForURL(base+'/notifications?type=leads')
  await page.goto(base+'/crm/today')
  await button('New lead').click()
  const panel=page.getByRole('dialog')
  await panel.getByLabel('Full Name').fill('Example WhatsApp')
  await panel.getByLabel('Mobile Number').fill('+12025550161')
  await panel.getByLabel('Interested in').fill('Pricing')
  await panel.getByRole('combobox',{name:'Owner',exact:true}).click()
  await page.getByRole('option',{name:'Test administrator'}).click()
  await panel.getByRole('button',{name:'Create lead'}).click()
  await panel.getByRole('heading',{name:'Example WhatsApp'}).waitFor()
  const context=page.context()
  await context.route('https://wa.me/**',route=>route.fulfill({body:'Simulated handoff'}))
  const popup=page.waitForEvent('popup')
  await button('WhatsApp').first().click()
  const handoff=await popup
  await handoff.waitForURL('https://wa.me/12025550161')
  await handoff.close()
  await choose(panel,'Result','Message sent')
  await button('Save WhatsApp').click()
  await panel.getByRole('alert').filter({hasText:'Fill in this field.'}).waitFor()
  await button('Nothing was sent').click()
  await panel.getByText(/WhatsApp was opened on/).waitFor({state:'hidden'})
  await page.goto(base+'/crm/whatsapp')
  await choose(page,'Tracking mode','One-click manual logging')
  await button('Save tracking settings').click()
  await page.getByText('Saved.',{exact:true}).waitFor()
  await page.goto(base+'/crm/leads')
  // A failed attempt is explained under its own row, and trying again clears the message.
  const row=page.getByRole('article',{name:'Example WhatsApp'})
  const failed=row.getByRole('alert').filter({hasText:'WhatsApp did not open.'})
  await page.route('**/crm/leads',route=>route.request().method()==='POST' ? route.abort() : route.continue())
  await row.getByRole('button',{name:'Open WhatsApp with Example WhatsApp'}).click()
  await failed.waitFor()
  const [message,frame]=[await failed.boundingBox(),await row.boundingBox()]
  assert.ok(message.width>frame.width-40 && message.y+message.height<=frame.y+frame.height,'the message fills one line of its row')
  await page.unroute('**/crm/leads')
  await page.getByText('Example WhatsApp',{exact:true}).first().click()
  await panel.getByRole('group',{name:'Kind of activity'}).getByRole('button',{name:'WhatsApp'}).click()
  await choose(panel,'Result','Message sent')
  await button('Save WhatsApp').click()
  await page.getByText('Saved.',{exact:true}).first().waitFor()
  for (const provider of ['meta','tiktok','google']) {
    const r=await page.request.post('/api/crm/social/'+provider,{data:{wrong:true}})
    assert.equal(r.status(),403)
  }
})

test('CRM dropdowns use the portal palette and keep keyboard selection on mobile and desktop',async t=>{
  const page=await signIn(t,'admin@roles.test')
  await page.goto(base+'/crm/whatsapp')
  const menu=page.getByRole('combobox',{name:'Tracking mode'})
  for (const [width,colorScheme] of [[320,'dark'],[1440,'light']]) {
    await page.setViewportSize({width,height:800})
    await page.emulateMedia({colorScheme})
    await menu.focus()
    await menu.press('Space')
    const list=page.getByRole('listbox')
    await list.waitFor()
    const [color,background,radius]=await list.evaluate(node=>{
      const style=getComputedStyle(node.closest('[data-open]') ?? node)
      return [style.color,style.backgroundColor,style.borderRadius]
    })
    assert.notEqual(color,background)
    assert.equal(radius,'0px')
    if(output) await page.screenshot({path:resolve(output,'lyra-menu-'+width+'.png')})
    await page.keyboard.press('Escape')
    await list.waitFor({state:'detached'})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  }
})

test('CRM Phase 08 registers a webhook through the portal, pauses capture and deduplicates replay',async t=>{
  const page=await signIn(t,'admin@roles.test')
  await page.goto(base+'/crm/social')
  const setup=page.locator('summary:visible').filter({hasText:'Server setup required'})
  await setup.locator('[data-slot="disclosure-chevron"]').waitFor()
  await setup.press('Enter')
  await page.getByText(/public HTTPS portal address/).first().waitFor()
  await setup.press('Space')
  const editor=page.locator('details:visible').filter({has:page.locator('summary').filter({hasText:'Connect Google Ads'})})
  await editor.locator('summary').click()
  const key='synthetic-portal-test-key-08'
  await editor.getByLabel('Customer ID').fill('810001')
  await editor.getByLabel('Account name').fill('Test acquisition')
  await editor.getByLabel('Approved lead form IDs').fill('invalid')
  await editor.getByLabel('Webhook key').fill(key)
  await editor.getByRole('button',{name:'Save webhook'}).click()
  await editor.getByRole('alert').waitFor()
  await page.locator('[data-sonner-toast][data-type="error"]').filter({hasText:'numeric lead form IDs'}).waitFor()
  assert.equal(await editor.getByLabel('Account name').inputValue(),'Test acquisition')
  await editor.getByLabel('Approved lead form IDs').fill('810002')
  await editor.getByRole('button',{name:'Save webhook'}).click()
  const rule=page.locator('form:visible').filter({hasText:'Test acquisition'}).filter({hasText:'Capture rule'})
  await rule.waitFor()
  await page.locator('[data-sonner-toast][data-type="success"]').filter({hasText:'Google Ads saved.'}).waitFor()
  assert.equal(await rule.getByRole('combobox',{name:'Capture rule'}).innerText(),'Off')
  async function setMode(mode) {
    await choose(rule,'Capture rule',mode==='off' ? 'Off' : 'Review first')
    await rule.getByRole('button',{name:'Save rule'}).click()
    await rule.getByText(mode==='off'?/· Off/:/· Review/).waitFor()
  }
  const send=async (google_key,lead_id)=>page.request.post('/api/crm/social/google',{data:{
    google_key,form_id:'810002',lead_id,user_column_data:[{column_id:'FULL_NAME',string_value:'Sample sender'}],
  }})
  await setMode('review')
  assert.equal((await send('wrong','ignored')).status(),403)
  assert.equal((await send(key,'sample-08')).status(),200)
  await setMode('off')
  assert.equal((await send(key,'disabled-08')).status(),200)
  await setMode('review')
  assert.equal((await send(key,'sample-08')).status(),200)
  await page.reload()
  assert.equal((await page.content()).includes(key),false)
  await rule.getByText(/1 waiting/).waitFor()
  await page.goto(base+'/crm/needs-review?by=forms')
  await page.getByRole('region',{name:'Waiting for a decision'}).locator('summary').first().click()
  await page.getByText('sample-08',{exact:true}).waitFor()
  assert.equal(await page.getByText('disabled-08',{exact:true}).count(),0)
})

test('CRM bulk actions change the selected leads, keep refused ones and restore from Deleted leads',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const button=name=>page.getByRole('button',{name,exact:true})
  const list='/w/'+groupWorkspace+'/crm/leads?q=Bulkcheck'
  for (const [name,phone] of [['Bulkcheck One','+12025550181'],['Bulkcheck Two','+12025550182']]) {
    await page.goto('/w/'+groupWorkspace+'/crm/leads')
    await button('New lead').click()
    const panel=page.getByRole('dialog')
    await panel.getByLabel('Full Name').fill(name)
    await panel.getByLabel('Mobile Number').fill(phone)
    await panel.getByLabel('Interested in').fill('Test drive')
    await button('Create lead').click()
    await panel.getByRole('form',{name:'Log activity'}).waitFor()
  }
  await page.goto(list)
  const bar=page.getByRole('group',{name:'Selected leads'})
  await page.getByRole('checkbox',{name:'Select Bulkcheck One'}).check()
  await bar.getByText('1 lead selected').waitFor()
  await page.getByRole('checkbox',{name:'Select this page'}).check()
  await bar.getByText('2 leads selected').waitFor()
  await bar.getByRole('button',{name:'Clear'}).click()
  assert.equal(await bar.getByRole('button').count(),0)
  await page.getByRole('checkbox',{name:'Select this page'}).check()
  // One of the two leaves in another window. The other one still changes, and the refused one stays selected with the reason.
  const other=await signIn(t,'admin@roles.test')
  await other.goto(list)
  await other.getByRole('button',{name:'Delete lead Bulkcheck Two'}).click()
  await other.getByRole('alertdialog').getByRole('button',{name:'Delete lead'}).click()
  await other.locator('[data-sonner-toast]').filter({hasText:'Lead deleted'}).waitFor()
  await bar.getByRole('button',{name:'Delete'}).click()
  const dialog=page.getByRole('alertdialog')
  await dialog.getByText('Bulkcheck One').waitFor()
  await dialog.getByRole('button',{name:'Delete 2 leads'}).click()
  await page.locator('[data-sonner-toast]').filter({hasText:'1 lead moved to Deleted leads.'}).waitFor()
  await page.getByRole('checkbox',{name:'Select Bulkcheck One'}).waitFor({state:'detached'})
  // The old address of the deleted leads still works and keeps its search.
  await page.goto('/w/'+groupWorkspace+'/crm/deleted?q=Bulkcheck')
  assert.equal(new URL(page.url()).search,'?q=Bulkcheck&state=deleted')
  await page.getByRole('checkbox',{name:'Select this page'}).check()
  await bar.getByRole('button',{name:'Restore'}).click()
  await page.locator('[data-sonner-toast]').filter({hasText:'2 leads restored.'}).waitFor()
  await page.goto(list)
  for (const name of ['Bulkcheck One','Bulkcheck Two']) await page.getByRole('checkbox',{name:'Select '+name}).waitFor()
  // The day lists use the same bar.
  await page.goto('/w/'+groupWorkspace+'/crm/today?q=Bulkcheck')
  await page.getByRole('checkbox',{name:'Select this page'}).check()
  await bar.getByText('2 leads selected').waitFor()
  await bar.getByRole('button',{name:'Move to stage'}).click()
  await page.getByRole('menuitem',{name:'Cold Call'}).click()
  await page.locator('[data-sonner-toast]').filter({hasText:'2 leads moved.'}).waitFor()
})

test('CRM leads are rated and tagged, and the list and the board share their filters',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const button=name=>page.getByRole('button',{name,exact:true})
  const leads='/w/'+groupWorkspace+'/crm/leads'
  for (const [name,phone] of [['Label One','+12025550191'],['Label Two','+12025550192']]) {
    await page.goto(leads)
    await button('New lead').click()
    const panel=page.getByRole('dialog')
    await panel.getByLabel('Full Name').fill(name)
    await panel.getByLabel('Mobile Number').fill(phone)
    await panel.getByLabel('Interested in').fill('Test drive')
    await button('Create lead').click()
    await panel.getByRole('form',{name:'Log activity'}).waitFor()
  }
  await page.goto(leads+'?q=Label')
  await button('No rating. Change the rating of Label One').press('Enter')
  await page.getByRole('menuitem',{name:'Hot',exact:true}).press('Enter')
  await button('Hot. Change the rating of Label One').waitFor()
  // The Rating field of the forms is the same rating, so the list names it once.
  assert.equal(await page.getByRole('article',{name:'Label One'}).getByText('Hot',{exact:true}).count(),1)
  await button('Details').click()
  await page.getByRole('menuitemcheckbox',{name:'Rating',exact:true}).waitFor()
  await page.keyboard.press('Escape')
  await button('No tags. Change the tags of Label One').press('Enter')
  const find=page.getByRole('textbox',{name:'Find or add a tag'})
  await find.fill('one, two')
  await page.getByText('A tag cannot contain a comma.').waitFor()
  await find.fill('ready to visit')
  await find.press('Enter')
  await button('Save tags').press('Enter')
  await button('ready to visit. Change the tags of Label One').waitFor()
  await find.waitFor({state:'hidden'})
  // The same name in other letters is the same tag.
  await page.getByRole('checkbox',{name:'Select Label Two'}).check()
  const bar=page.getByRole('group',{name:'Selected leads'})
  await bar.getByRole('button',{name:'Tags'}).click()
  await find.fill('READY TO VISIT')
  await find.press('Enter')
  await button('Add').click()
  await page.locator('[data-sonner-toast]').filter({hasText:'1 lead tagged.'}).waitFor()
  await button('ready to visit. Change the tags of Label Two').waitFor()

  await button('Filters').click()
  const filters=page.getByRole('dialog')
  await filters.getByRole('checkbox',{name:'Hot'}).press('Space')
  await filters.getByRole('checkbox',{name:'ready to visit'}).press('Space')
  await button('Apply filters').click()
  await page.waitForURL(/rating=hot/)
  await page.getByRole('checkbox',{name:'Select Label Two'}).waitFor({state:'detached'})
  await page.getByRole('checkbox',{name:'Select Label One'}).waitFor()
  await page.getByRole('textbox',{name:'Filter name'}).fill('Hot and ready')
  await button('Save filter').click()
  await page.getByRole('list',{name:'Saved filters'}).getByRole('link',{name:'Hot and ready'}).waitFor()
  await page.getByRole('link',{name:'Board',exact:true}).click()
  const board=page.getByRole('region',{name:'Pipeline stages'})
  await board.getByText('Label One',{exact:true}).waitFor()
  assert.equal(await board.getByText('Label Two',{exact:true}).count(),0)
  await page.goto('/w/'+groupWorkspace+'/crm/pipeline')
  await board.getByText('Label Two',{exact:true}).waitFor()
  await page.getByRole('list',{name:'Saved filters'}).getByRole('link',{name:'Hot and ready'}).waitFor()
  await page.goto(leads+'?q=Label&rating=cold')
  await page.getByText('No matching records').waitFor()
})

test('the + menu of a lead stays under the pointer, and each choice opens its own form',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const button=name=>page.getByRole('button',{name,exact:true})
  const item=name=>page.getByRole('menuitem',{name,exact:true})
  const leads='/w/'+groupWorkspace+'/crm/leads'
  await page.goto(leads)
  await button('New lead').click()
  const panel=page.getByRole('dialog')
  await panel.getByLabel('Full Name').fill('Plus menu')
  await panel.getByLabel('Mobile Number').fill('+12025550193')
  await panel.getByLabel('Interested in').fill('Test drive')
  await panel.getByLabel('Source').fill('Demo · Menu')
  await button('Create lead').click()
  const form=panel.getByRole('form',{name:'Log activity'})
  await form.waitFor()
  await page.goto(leads+'?q=Plus+menu')
  const plus=button('More actions for Plus menu')
  await plus.waitFor()
  // A training record has no WhatsApp button, which leaves six. The menu's own hidden elements must not count as a seventh.
  assert.equal(await plus.locator('xpath=../button').count(),6)
  const place=async()=>Math.round((await plus.boundingBox()).x)
  const closed=await place()
  // A person holds the button for a moment. If the row moves meanwhile, the menu takes the release as "cancel" and closes.
  await plus.click({delay:250})
  await item('Add a note').waitFor()
  assert.equal(await place(),closed,'Delete must not slide under the pointer when the menu opens')

  await item('Schedule a follow-up').click()
  await form.getByRole('button',{name:'Plan follow-up'}).waitFor()
  assert.ok(await form.getByLabel(/^Date and time/).evaluate(field=>field.required))
  // Choosing Note by hand makes it an ordinary note again.
  await form.getByRole('button',{name:'Note',exact:true}).click()
  await form.getByRole('button',{name:'Save note'}).waitFor()
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'hidden'})
  await plus.click()
  await item('Add a note').click()
  await form.getByRole('button',{name:'Save note'}).waitFor()
  assert.equal(await form.getByLabel(/^Date and time/).evaluate(field=>field.required),false)
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'hidden'})

  // Tags open from the menu too, also for someone who hides them in the rows.
  const shown=()=>page.getByRole('menuitemcheckbox',{name:'Tags'})
  await button('Details').click()
  await shown().click()
  await page.keyboard.press('Escape')
  await button('No tags. Change the tags of Plus menu').waitFor({state:'detached'})
  await plus.press('Enter')
  await item('Tags').press('Enter')
  const find=page.getByRole('textbox',{name:'Find or add a tag'})
  await find.fill('from the menu')
  await find.press('Enter')
  await button('Save tags').press('Enter')
  await find.waitFor({state:'detached'})
  await button('Details').click()
  await shown().click()
  await page.keyboard.press('Escape')
  await button('from the menu. Change the tags of Plus menu').waitFor()
})

test('CRM meeting times are chosen in the portal calendar',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const button=name=>page.getByRole('button',{name,exact:true})
  const leads='/w/'+groupWorkspace+'/crm/leads'
  await page.goto(leads)
  await button('New lead').click()
  const panel=page.getByRole('dialog').first()
  await panel.getByLabel('Full Name').fill('Calendar check')
  await panel.getByLabel('Mobile Number').fill('+12025550194')
  await panel.getByLabel('Interested in').fill('Test drive')
  await button('Create lead').click()
  await panel.getByRole('form',{name:'Log activity'}).waitFor()
  await page.goto(leads+'?q=Calendar+check')
  await button('Schedule a meeting with Calendar check').click()
  const start=panel.getByLabel(/^Meeting time/), end=panel.getByLabel(/^End time/)
  const picker=page.locator('[data-slot=popover-content]')
  const day=number=>picker.locator('td:not([data-outside]) button').filter({hasText:new RegExp('^'+number+'$')})
  await button('Open calendar for meeting time').click()
  await picker.getByRole('button',{name:/next month/i}).click()
  await day(15).click()
  assert.match(await start.inputValue(),/^\d{4}-\d{2}-15T10:00$/)
  await picker.getByLabel('Time').fill('14:30')
  assert.match(await start.inputValue(),/-15T14:30$/)
  // Another day keeps the time that was typed.
  await day(16).click()
  assert.match(await start.inputValue(),/-16T14:30$/)
  await picker.getByRole('button',{name:'Done'}).click()
  await picker.waitFor({state:'detached'})
  // The end opens on the month of the start, cannot be an earlier day, and begins with the next full hour.
  await button('Open calendar for end time').click()
  assert.ok(await day(15).isDisabled())
  await day(16).click()
  assert.equal(await end.inputValue(),(await start.inputValue()).replace('14:30','15:00'))
  await page.keyboard.press('Escape')
  await picker.waitFor({state:'detached'})
  // A click in the field opens the same calendar, not the one of the browser, and typing goes on beside it.
  assert.equal(await start.evaluate(field=>new Promise(done=>{
    // The portal clicks its own calendar button inside this click, so wait for the click of the field.
    document.addEventListener('click',event=>{ if (event.target===field) done(event.defaultPrevented) })
    field.click()
  })),true)
  await picker.waitFor()
  await start.focus()
  await start.fill((await start.inputValue()).replace('-16T','-18T'))
  assert.equal(await picker.locator('[data-selected-single=true]').innerText(),'18')
  // The month opens the menu of the portal, and Escape closes that menu first.
  assert.equal(await picker.locator('select').count(),0)
  const month=picker.getByRole('combobox',{name:/month/i}), shown=await month.innerText(), other=shown==='Mar' ? 'Apr' : 'Mar'
  await month.click()
  await page.getByRole('option',{name:other,exact:true}).click()
  assert.equal(await month.innerText(),other)
  await month.click()
  await page.getByRole('listbox').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('listbox').waitFor({state:'detached'})
  assert.equal(await picker.count(),1)
  await page.keyboard.press('Escape')
  await picker.waitFor({state:'detached'})
  // A picked time counts as typed, so closing asks first.
  await page.keyboard.press('Escape')
  await page.getByRole('alertdialog').getByText('Leave without saving?').waitFor()
})

test('CRM deals are their own records on the lead, the list and the board',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const button=name=>page.getByRole('button',{name,exact:true})
  const crm='/w/'+groupWorkspace+'/crm/'
  const panel=page.getByRole('dialog'), list=panel.getByRole('list',{name:'Deals',exact:true})
  await page.goto(crm+'leads')
  await button('New lead').click()
  await panel.getByLabel('Full Name').fill('Deal Person')
  await panel.getByLabel('Mobile Number').fill('+12025550195')
  await panel.getByLabel('Interested in').fill('Corner unit')
  await button('Create lead').click()
  await panel.getByRole('tab',{name:/^Deals/}).click()
  // Two deals on one lead, the first with the name of the interest.
  await button('New deal').click()
  await panel.getByLabel('Amount').fill('1000')
  await button('Add deal').click()
  await list.getByText('Corner unit',{exact:true}).waitFor()
  await button('New deal').click()
  await panel.getByLabel('Deal name').fill('Parking place')
  await button('Add deal').click()
  await list.getByText('Parking place',{exact:true}).waitFor()
  await list.getByText('No amount yet',{exact:true}).waitFor()
  await button('New. Change stage for Parking place').click()
  await page.getByRole('menuitem',{name:'Negotiation',exact:true}).click()
  await button('Negotiation. Change stage for Parking place').waitFor()
  // Losing one asks for the reason and leaves the lead open.
  await button('Negotiation. Change stage for Parking place').click()
  await page.getByRole('menuitem',{name:'Closed Lost',exact:true}).click()
  await button('Mark lost').click()
  await panel.getByText('Fill in this field.').waitFor()
  await panel.getByLabel('Loss reason').fill('Too small')
  await button('Mark lost').click()
  await list.getByText('Reason: Too small').waitFor()
  await panel.getByRole('tab',{name:'Activity'}).click()
  await panel.getByRole('form',{name:'Log activity'}).waitFor()
  // A lost lead takes its open deals with it, and says so first.
  await panel.getByRole('form',{name:'Log activity'}).getByRole('combobox',{name:'Stage',exact:true}).click()
  await page.getByRole('option',{name:/^Low Budget/}).click()
  await panel.getByText('This also closes the open deal of this lead as lost.').waitFor()
  await page.keyboard.press('Escape')
  await button('Leave without saving').click()
  await panel.waitFor({state:'hidden'})

  await page.goto(crm+'deals?q=Deal+Person')
  const table=page.getByRole('table',{name:'Deals'})
  await table.getByRole('link',{name:'Corner unit',exact:true}).waitFor()
  await page.getByRole('navigation',{name:'Deal stages'}).getByRole('link',{name:/^All deals ?2/}).waitFor()
  await page.getByRole('checkbox',{name:/^Select Corner unit/}).check()
  await page.getByRole('group',{name:'Selected deals'}).getByRole('button',{name:'Move to stage'}).click()
  await page.getByRole('menuitem',{name:'Proposal Creation',exact:true}).click()
  await page.locator('[data-sonner-toast]').filter({hasText:'1 deal moved.'}).waitFor()
  await page.getByRole('link',{name:'Board',exact:true}).click()
  const board=page.getByRole('region',{name:'Deal stages'})
  await board.getByRole('region',{name:'Proposal Creation'}).getByText('Corner unit',{exact:true}).waitFor()
  await board.getByRole('region',{name:'Closed Lost'}).getByText('Parking place',{exact:true}).waitFor()
  // Winning from the board opens the deal, because the lead may still need something first.
  await button('Proposal Creation. Change stage for Corner unit').press('Enter')
  await page.getByRole('menuitem',{name:'Closed Won',exact:true}).press('Enter')
  await button('Mark won').click()
  await panel.getByText('1 deal, EGP 1,000',{exact:true}).waitFor()
  await panel.getByRole('tab',{name:'Activity'}).click()
  await panel.getByText('This lead is won. Its other deals continue under Deals.').waitFor()
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'hidden'})
  assert.equal(await board.getByRole('button',{name:/Change stage for Corner unit/}).count(),0)
})

test('CRM hides the number of a lead that is not yours until you open it, and keeps a log',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const button=name=>page.getByRole('button',{name,exact:true})
  const crm='/w/'+groupWorkspace+'/crm/'
  const show=name=>page.getByRole('button',{name:'Show the phone number of '+name})
  async function bring(csv) {
    await page.goto(crm+'imports')
    await page.getByLabel('Source system').fill('Website')
    await page.getByLabel('Source account').fill('Hidden numbers')
    await page.getByLabel('CSV or Excel workbook').setInputFiles({name:'data.csv',mimeType:'text/csv',buffer:Buffer.from('ref,name,phone,interest\n'+csv)})
    await choose(page,'Import mode','New, route on import')
    await button('Map columns').click()
    await button('Preview import').click()
    await button('Confirm import').click()
    await page.getByText('Batch report',{exact:true}).waitFor()
  }
  await bring('H1,Hidden example,+12025550171,Quotes')
  await page.goto(crm+'leads?q=Hidden+example')
  const row=page.getByRole('article',{name:'Hidden example'})
  await row.getByText('+120••••••71',{exact:true}).waitFor()
  assert.equal((await page.content()).includes('2025550171'),false)
  await show('Hidden example').focus()
  await page.keyboard.press('Enter')
  const number=row.getByText('+12025550171',{exact:true})
  await number.waitFor()
  assert.ok(await number.evaluate(node=>node===document.activeElement),'the keyboard stays at the number')

  // The name is a link: Back closes the record, and it can open in a new tab.
  const link=row.getByRole('link',{name:/^Hidden example/}), panel=page.getByRole('dialog')
  await link.click()
  await panel.getByRole('tab',{name:'Details'}).waitFor()
  assert.match(page.url(),/[?&]lead=/)
  await page.goBack()
  await panel.waitFor({state:'hidden'})
  assert.doesNotMatch(page.url(),/[?&]lead=/)
  const [tab]=await Promise.all([page.context().waitForEvent('page'),link.click({modifiers:['ControlOrMeta']})])
  await tab.getByRole('dialog').getByRole('tab',{name:'Details'}).waitFor()
  await tab.close()

  // Someone who never saw the number can still correct the name.
  await link.click()
  await panel.getByText('+120••••••71',{exact:true}).waitFor()
  await panel.getByRole('tab',{name:'Details'}).click()
  await panel.getByRole('button',{name:'Edit details'}).click()
  assert.equal(await panel.getByLabel('Mobile Number').inputValue(),'')
  await panel.getByLabel('Full Name').fill('Hidden renamed')
  await panel.getByRole('button',{name:'Save details'}).click()
  await panel.getByRole('heading',{name:'Hidden renamed'}).waitFor()
  await panel.getByRole('button',{name:'Show the phone number of Hidden renamed'}).click()
  await panel.getByText('+12025550171',{exact:true}).waitFor()
  // A corrected number must not leave the old one on screen.
  await panel.getByRole('button',{name:'Edit details'}).click()
  await panel.getByLabel('Mobile Number').fill('+1 202 555 0271')
  await panel.getByRole('button',{name:'Save details'}).click()
  await panel.getByRole('button',{name:'Show the phone number of Hidden renamed'}).click()
  await panel.getByText('+12025550271',{exact:true}).waitFor()

  await page.goto(crm+'leads?q=550271')
  await page.getByText(/at least 9 digits/).waitFor()
  await page.goto(crm+'leads?q=2025550271')
  await page.getByRole('article',{name:'Hidden renamed'}).waitFor()

  await bring('H2,Hidden repeat,+12025550271,')
  await page.goto(crm+'needs-review?by=repeats')
  const match=page.getByRole('region',{name:'Waiting for a decision'}).locator('details').filter({hasText:'Hidden repeat'})
  await match.locator('summary').click()
  await match.getByText('Same number').waitFor()
  assert.equal((await page.content()).includes('2025550271'),false)
  await match.getByRole('button',{name:'Show the phone number of Hidden repeat'}).click()
  await match.getByText('+12025550271',{exact:true}).waitFor()

  await page.goto(crm+'history')
  await page.getByRole('link',{name:'Opened phone numbers'}).click()
  await page.getByRole('article').getByText('Repeat inquiry',{exact:true}).waitFor()
  assert.equal(await page.getByRole('article').filter({hasText:'+120••••••71'}).count(),4)
  await page.getByRole('row',{name:'Test administrator 4 4'}).waitFor()
  assert.equal((await page.content()).includes('20255502'),false)
  for (const width of [1440,390,320]) {
    await page.setViewportSize({width,height:860})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    if (output) await page.screenshot({path:resolve(output,'opened-'+width+'.png')})
  }
  await page.goto(crm+'history?by=phones&p=9')
  await page.getByRole('article').first().waitFor()
  assert.equal(await page.getByRole('article').count(),4)
  await page.getByRole('link',{name:/^Lead \d+$/}).first().click()
  await page.getByRole('dialog').getByRole('heading',{name:'Hidden renamed'}).waitFor()
  await page.keyboard.press('Escape')

  await page.goto(crm+'leads?q=Hidden+renamed')
  await button('Delete lead Hidden renamed').click()
  await page.getByRole('alertdialog').getByRole('button',{name:'Delete lead'}).click()
  await page.locator('[data-sonner-toast]').filter({hasText:'Lead deleted'}).waitFor()
  await page.goto(crm+'deleted?q=Hidden+renamed')
  await show('Hidden renamed').click()
  await page.getByText('+12025550271',{exact:true}).waitFor()
})

test('CRM lead record keeps typed text, warns about a second window and guards its files',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const button=name=>page.getByRole('button',{name,exact:true})
  const panel=page.getByRole('dialog').filter({has:page.getByRole('tablist')})
  const ask=page.getByRole('alertdialog',{name:'Leave without saving?'})
  // Back inside the portal gets the record's own question. A full page load gets the browser's.
  await page.goto('/w/'+groupWorkspace+'/crm/today')
  await page.getByRole('link',{name:'Leads',exact:true}).click()
  await page.waitForURL(/crm\/leads/)
  await button('New lead').click()
  await page.getByRole('dialog').getByLabel('Full Name').fill('Record check')
  await page.getByRole('dialog').getByLabel('Mobile Number').fill('+12025550185')
  await page.getByRole('dialog').getByLabel('Interested in').fill('Test drive')
  await button('Create lead').click()
  await panel.getByRole('heading',{name:'Record check'}).waitFor()

  const note=panel.getByLabel('Note')
  await note.fill('Half a note')
  await panel.getByRole('tab',{name:'Details'}).click()
  await panel.getByRole('tab',{name:'Activity'}).click()
  await panel.getByRole('button',{name:'Note',exact:true}).click()
  await page.keyboard.press('Escape')
  await ask.getByRole('button',{name:'Keep editing'}).click()
  await ask.waitFor({state:'hidden'})
  assert.equal(await note.inputValue(),'Half a note')
  const record=page.url()
  await page.goBack({timeout:3000}).catch(()=>{})
  await ask.getByRole('button',{name:'Keep editing'}).click()
  await ask.waitFor({state:'hidden'})
  assert.equal(page.url(),record)

  // Two windows on the same lead: the second one is told, keeps its text and can then save.
  const other=await signIn(t,'admin@roles.test')
  await other.goto(record)
  const second=other.getByRole('dialog').filter({has:other.getByRole('tablist')})
  await second.getByRole('tab',{name:'Details'}).click()
  await second.getByRole('button',{name:'Edit details'}).click()
  await second.getByLabel('Full Name').fill('Record renamed')
  await button('Save note').click()
  await panel.getByRole('tabpanel',{name:'Activity'}).getByText('Half a note',{exact:true}).waitFor()
  await panel.getByRole('tab',{name:'Details'}).click()
  await panel.getByRole('button',{name:'Edit details'}).click()
  await panel.getByLabel('Interested in').fill('Second test drive')
  await panel.getByRole('button',{name:'Save details'}).click()
  await panel.getByRole('button',{name:'Edit details'}).waitFor()
  await second.getByRole('button',{name:'Save details'}).click()
  await second.getByText(/This lead changed after you opened it/).waitFor()
  assert.equal(await second.getByLabel('Full Name').inputValue(),'Record renamed')
  await second.getByRole('button',{name:'Load the latest version'}).click()
  await second.getByRole('status').filter({hasText:/./}).waitFor({state:'hidden'})
  assert.equal(await second.getByLabel('Interested in').inputValue(),'Second test drive')
  await second.getByRole('button',{name:'Save details'}).click()
  await second.getByRole('heading',{name:'Record renamed'}).waitFor()
  await second.getByRole('definition').filter({hasText:'Second test drive'}).waitFor()

  // Only late follow-ups are offered as done, so a save never completes the one it just planned.
  await page.goto(record)
  const old=panel.getByRole('checkbox',{name:/^Complete the open follow-up/})
  await panel.getByRole('button',{name:'Note',exact:true}).click()
  await panel.getByLabel(/^Date and time/).evaluate(input=>input.removeAttribute('min'))
  await panel.getByLabel(/^Date and time/).fill('2026-01-05T10:00')
  await button('Plan follow-up').click()
  await panel.getByRole('status').filter({hasText:'Choose a future time for the follow-up'}).waitFor()
  // The minute of now is still accepted, and it is late as soon as it is saved.
  if (new Date().getSeconds()>45) await page.waitForTimeout(16000)
  const now=new Date(), today=now.toLocaleDateString('en-GB',{timeZone:'Africa/Cairo',day:'numeric',month:'short'}).replace('Sept','Sep')
  await panel.getByLabel(/^Date and time/).fill(now.toLocaleString('sv-SE',{timeZone:'Africa/Cairo'}).slice(0,16).replace(' ','T'))
  await button('Plan follow-up').click()
  const late=panel.getByRole('checkbox',{name:new RegExp('^Complete the open follow-up of '+today)})
  await late.waitFor()
  assert.equal(await old.isChecked(),true)
  await panel.getByRole('button',{name:'Tomorrow'}).click()
  await button('Plan follow-up').click()
  await late.waitFor({state:'hidden'})
  assert.equal(await old.isChecked(),false)

  await panel.getByRole('tab',{name:'Files'}).click()
  await panel.locator('input[type=file]').setInputFiles({name:'wrong.pdf',mimeType:'application/pdf',buffer:Buffer.from('plain text, not a document')})
  await panel.getByRole('alert').filter({hasText:'Choose a JPG'}).waitFor()
  await panel.locator('input[type=file]').setInputFiles({name:'Contract.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF\n')})
  const link=await panel.getByRole('link',{name:'Contract.pdf'}).getAttribute('href')
  const file=await page.request.get(link)
  assert.equal(file.status(),200)
  assert.equal(file.headers()['content-type'],'application/pdf')
  await page.context().clearCookies()
  const refused=await page.request.get(link,{maxRedirects:0})
  assert.notEqual(refused.status(),200)
  assert.equal((await refused.text()).includes('%PDF'),false)
})

test('what was typed for a known number is in the history of the lead and in Needs review',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const button=name=>page.getByRole('button',{name,exact:true})
  const crm='/w/'+groupWorkspace+'/crm/', panel=page.getByRole('dialog')
  const told=text=>page.locator('[data-sonner-toast]').filter({hasText:text}).waitFor()
  async function add(name,interest,answers={}) {
    await page.goto(crm+'leads')
    await button('New lead').click()
    await panel.getByLabel('Full Name').fill(name)
    await panel.getByLabel('Mobile Number').fill('+12025550187')
    await panel.getByLabel('Interested in').fill(interest)
    for (const [label,value] of Object.entries(answers)) await panel.getByLabel(new RegExp('^'+label)).fill(value)
    await button('Create lead').click()
  }
  await add('Known buyer','Test drive')
  await panel.getByRole('heading',{name:'Known buyer'}).waitFor()
  await add('Known again','Test drive',{Description:'Wants a blue one'})
  await told('what you typed is in its history')
  await panel.getByRole('heading',{name:'Known buyer'}).waitFor()
  await panel.getByRole('tabpanel',{name:'Activity'}).getByText('Description: Wants a blue one').waitFor()

  // This interest is the word for "none given", so somebody has to decide.
  await add('Known third','Interest pending',{City:'Giza'})
  await told('decide who gets it')
  await page.goto(crm+'needs-review?by=repeats')
  const match=page.getByRole('region',{name:'Waiting for a decision'}).locator('details').filter({hasText:'Known third'})
  await match.locator('summary').click()
  await match.getByText('City: Giza').waitFor()
  await match.getByRole('button',{name:'New lead for this contact'}).click()
  await told('New lead added to the contact.')
  // The city belongs to the contact, so both of its leads show it.
  await page.goto(crm+'leads?q=Known+buyer')
  await page.getByRole('article',{name:'Known buyer'}).first().getByRole('link',{name:/^Known buyer/}).click()
  await panel.getByRole('tab',{name:'Details'}).click()
  await panel.getByRole('definition').filter({hasText:'Giza'}).waitFor()
})

test('CRM admin can cancel deletion, review deleted leads and restore their history',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const button=name=>page.getByRole('button',{name,exact:true})
  await page.goto('/w/'+groupWorkspace+'/crm/leads')
  await button('New lead').click()
  const panel=page.getByRole('dialog')
  await panel.getByLabel('Full Name').fill('Recovery example')
  await panel.getByLabel('Mobile Number').fill('+12025550196')
  await panel.getByLabel('Interested in').fill('Test drive')
  await button('Create lead').click()
  await panel.getByRole('form',{name:'Log activity'}).waitFor()
  await page.goto('/w/'+groupWorkspace+'/crm/leads')
  const trigger=button('Delete lead Recovery example')
  await trigger.waitFor()
  await page.setViewportSize({width:320,height:860})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  if(output) await page.screenshot({path:resolve(output,'active-320.png')})
  await page.setViewportSize({width:1440,height:860})
  await trigger.click()
  await page.keyboard.press('Escape')
  await page.getByRole('alertdialog').waitFor({state:'hidden'})
  await trigger.click()
  await page.getByRole('alertdialog').getByRole('button',{name:'Delete lead'}).click()
  const toast=page.locator('[data-sonner-toast]').filter({hasText:'Lead deleted'})
  await toast.waitFor()
  await trigger.waitFor({state:'detached'})
  if(output) await toast.screenshot({path:resolve(output,'lead-toast.png')})
  await toast.getByRole('button',{name:'Dismiss notification'}).click()
  await page.locator('main').getByRole('link',{name:'Deleted leads',exact:true}).click()
  const restore=button('Restore lead Recovery example')
  await restore.waitFor()
  await page.getByRole('searchbox',{name:'Search visible leads'}).fill('Recovery example')
  await page.getByRole('searchbox',{name:'Search visible leads'}).press('Enter')
  await page.waitForURL(/q=Recovery.*state=deleted|state=deleted.*q=Recovery/)
  await restore.waitFor()
  for (const [width,colorScheme] of [[1440,'light'],[320,'dark']]) {
    await page.setViewportSize({width,height:860})
    await page.emulateMedia({colorScheme})
    await page.evaluate(()=>document.fonts.ready)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    if(output) await page.screenshot({path:resolve(output,'recovery-'+width+'.png')})
  }
  await restore.click()
  const restored=page.locator('[data-sonner-toast]').filter({hasText:'Lead restored'})
  await restored.waitFor()
  await restore.waitFor({state:'detached'})
  if(output) await restored.screenshot({path:resolve(output,'restore-toast.png')})
  await page.getByRole('link',{name:'Clear filters'}).click()
  await trigger.waitFor()
})

test('historical dates load a full scrollable series and a spike never crosses zero',async t=>{
  const page=await signIn(t,platformEmail)
  await page.goto('/w/'+largeWorkspace+'/listening')
  const dates=page.getByRole('form',{name:'Activity date range'})
  await dates.getByLabel('From',{exact:true}).fill('2024-01-01')
  await dates.getByLabel('To',{exact:true}).fill('2024-03-31')
  await dates.getByRole('button',{name:'Apply'}).click()
  await page.waitForURL(url=>url.searchParams.get('from')==='2024-01-01')
  const activity=page.getByRole('region',{name:'Listening activity',exact:true})
  await activity.locator('.recharts-line-curve').first().waitFor()
  for (const [width,colorScheme] of [[390,'light'],[1440,'dark']]) {
    await page.setViewportSize({width,height:900})
    await page.emulateMedia({colorScheme})
    const plot=activity.getByRole('region',{name:/timeline/})
    // Just after the window grows, the side menu is not there yet and the chart has room for everything.
    await plot.evaluate(async node=>{ while (node.scrollWidth<=node.clientWidth) await new Promise(requestAnimationFrame) })
    const path=activity.locator('.recharts-line-curve').first()
    assert.ok(await path.evaluate(p=>p.getBBox().y+p.getBBox().height<=p.getPointAtLength(p.getTotalLength()).y+0.1))
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await plot.evaluate(node=>{node.scrollLeft=0;node.blur()})
    const bounds=await plot.boundingBox()
    await page.mouse.move(bounds.x+bounds.width-25,bounds.y+bounds.height/2)
    const tip=plot.locator('.recharts-tooltip-wrapper')
    await tip.waitFor()
    const rect=await tip.boundingBox()
    assert.ok(rect.x>=bounds.x && rect.x+rect.width<=bounds.x+bounds.width+1)
    await page.mouse.move(1,1)
    await tip.waitFor({state:'hidden'})
    if(output) await activity.screenshot({path:resolve(output,'activity-'+width+'.png')})
    await plot.focus()
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(()=>document.activeElement.scrollLeft>0)
    await plot.evaluate(node=>node.scrollLeft=0)
  }
  for (const measure of ['Reactions','Posts']) {
    await activity.getByRole('button',{name:new RegExp('^'+measure+' ')}).click()
    await activity.getByRole('heading',{name:new RegExp('^'+measure+' by')}).waitFor()
  }
  await activity.getByRole('link',{name:'Last 30 days'}).click()
  await page.waitForURL(url=>!url.searchParams.has('from'))
})

test('future assignments link to a specific task and CRM reviews open their request',async t=>{
  const page=await signIn(t,platformEmail)
  const id='c7500000-0000-4000-8000-000000000001'
  const common={workspace,workspaceName:'Campaigns',when:new Date().toISOString(),task:null,personal:true,read:false,invited:false,staffView:false,report:null}
  const items=[
    {...common,id:'3',task:'Prepare launch brief',taskId:id,eventDay:'2030-02-04',area:'task',action:'assigned'},
    {...common,id:'2',area:'crm',action:'approval',leadId:id,interest:'Fleet quote'},
    {...common,id:'1',area:'crm',action:'assigned',leadId:id,interest:'Test drive'},
  ]
  await page.route('**/api/notifications?view=*',route=>route.fulfill({json:{unread:3,latestUnread:'3',items,next:null}}))
  await page.goto(base+'/operations?range-mission-review=custom:2024-11-01:2024-11-30')
  const section=page.locator('#dashboard-mission-review')
  await section.getByText('No tasks were created in this period.').waitFor()
  for(const [width,colorScheme] of [[390,'light'],[1440,'dark']]){
    await page.setViewportSize({width,height:900})
    await page.emulateMedia({colorScheme})
    if(output) await section.screenshot({path:resolve(output,'tasks-'+width+'.png')})
    await page.getByRole('button',{name:/^Notifications, 3/}).click()
    const inbox=page.getByRole('list',{name:'Latest notifications'})
    await inbox.getByText(/Due Feb 4, 2030/).waitFor()
    assert.ok((await inbox.getByRole('link',{name:/task was assigned/}).getAttribute('href')).includes('?task='+id))
    assert.equal(await inbox.getByRole('link',{name:/needs your decision/}).getAttribute('href'),base+'/crm/needs-review?lead='+id)
    assert.equal(await inbox.getByRole('link',{name:/lead was assigned/}).getAttribute('href'),base+'/crm/leads?lead='+id)
    if(output) await inbox.locator('..').screenshot({path:resolve(output,'inbox-'+width+'.png')})
    await page.keyboard.press('Escape')
    await inbox.waitFor({state:'hidden'})
  }
})

test('leads that wait for an owner are rated and given away in the list and in Needs review, and the card says more about them',async t=>{
  const crm='/w/'+demoWorkspace+'/crm/', owner=await demoApi(1), page=await signIn(t,demoPerson(1),/\/w\//)
  const name='Waits '+Date.now(), phone='+20112'+String(Date.now()).slice(-7), row=page.getByRole('article',{name}).first(), bar=page.getByRole('group',{name:'Selected leads'})
  const add=lead=>owner.rpc('crm_command',{token:crypto.randomUUID(),cmd:{kind:'create',phone,source:'Manual',...lead}})
  // A manager gives every lead away, only for this one.
  const {routing}=await owner.rpc('crm_intake',{cmd:{kind:'data',page:'crmRouting'}}), save=async method=>{
    const {routing:now}=await owner.rpc('crm_intake',{cmd:{kind:'data',page:'crmRouting'}})
    await owner.rpc('crm_intake',{cmd:{kind:'routing',routing:{...now,method}}})
  }
  await save('manual')
  const more=['One','Two'].map(which=>'Waiting '+which+' '+Date.now())
  try {
    await add({name,interest:'Monthly retainer'})
    for (const [index,other] of more.entries()) await add({name:other,interest:'Monthly retainer',phone:phone.slice(0,-1)+((Number(phone.at(-1))+index+1)%10)})
  } finally { await save(routing.method) }
  await page.goto(crm+'today?view=unassigned&size=100')
  await row.getByRole('checkbox',{name:'Select '+name}).first().check()
  await bar.getByRole('button',{name:'Assign',exact:true}).waitFor()
  await bar.getByRole('button',{name:'Rating',exact:true}).click()
  await page.getByRole('menuitem',{name:'Hot',exact:true}).click()
  await page.locator('[data-sonner-toast]').filter({hasText:'1 lead rated.'}).waitFor()

  // The same contact writes again. The inquiry can join, but the lead gets its owner only through its own request.
  const again='Again '+Date.now()
  await add({name:again,interest:'Interest pending'})
  await page.goto(crm+'needs-review?by=repeats')
  const match=page.getByRole('region',{name:'Waiting for a decision'}).locator('details').filter({hasText:again})
  await match.locator('summary').click()
  await match.getByRole('button',{name:'Join this lead'}).waitFor()
  assert.equal(await match.getByRole('combobox',{name:'Owner after joining'}).count(),0)
  await match.getByRole('button',{name:'Join this lead'}).click()
  await page.locator('[data-sonner-toast]').filter({hasText:'The inquiry joined the lead.'}).waitFor()

  // Resting on the row, or reaching its name with the keyboard, opens a card. It has no number and no buttons, and it goes away with a click.
  await page.goto(crm+'leads?q='+encodeURIComponent(name))
  const card=page.locator('[data-slot=preview-card-content]'), link=row.getByRole('link',{name}), sheet=page.getByRole('dialog')
  await link.hover()
  await card.getByText('Unassigned').waitFor()
  await card.getByText('Manual assignment',{exact:true}).waitFor()
  assert.equal((await card.innerText()).includes(phone.slice(-4)),false,'no number in the card')
  assert.equal(await card.getByRole('button').count(),0)
  await page.mouse.move(0,0)
  await card.waitFor({state:'hidden'})
  await row.getByRole('checkbox').first().focus()
  await page.keyboard.press('Tab')
  await card.waitFor()
  await page.keyboard.press('Escape')
  await card.waitFor({state:'hidden'})
  assert.ok(await link.evaluate(item=>item===document.activeElement),'the keyboard stays on the name')
  await link.click()
  await sheet.getByRole('tab',{name:'Details'}).waitFor()
  await page.waitForTimeout(800)
  assert.equal(await card.count(),0,'no card over the open record')
  await page.goto(crm+'leads?q='+encodeURIComponent(name))

  // One lead from its row. The list offers only people who take leads, and the reason is there already.
  const give=async()=>{
    assert.equal(await sheet.getByLabel('Reason').inputValue(),'First assignment')
    await sheet.getByRole('combobox',{name:'Owner',exact:true}).click()
    await page.getByRole('option').first().click()
    await sheet.getByRole('button',{name:'Assign',exact:true}).click()
  }
  await row.getByRole('button',{name:'Assign '+name}).click()
  await give()
  await page.locator('[data-sonner-toast]').filter({hasText:'1 lead assigned.'}).waitFor()
  await row.getByRole('button',{name:'Change the owner of '+name}).waitFor()
  await sheet.waitFor({state:'hidden'})
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')?.startsWith('Change the owner of '))

  // Two at once in Needs review.
  await page.goto(crm+'needs-review?by=assignments')
  for (const other of more) await page.getByRole('checkbox',{name:'Select '+other}).check()
  await bar.getByRole('button',{name:'Assign',exact:true}).click()
  await sheet.getByRole('heading',{name:'Assign 2 leads'}).waitFor()
  await give()
  await page.locator('[data-sonner-toast]').filter({hasText:'2 leads assigned.'}).waitFor()
  for (const other of more) await page.getByRole('checkbox',{name:'Select '+other}).waitFor({state:'detached'})
})

test('the Sales overview and the tile of open tasks open the records behind their numbers',async t=>{
  const home='/w/'+demoWorkspace
  const behind=(page,pager,count)=>page.getByRole('navigation',{name:pager,exact:true}).getByText(new RegExp(' of '+count+'$')).waitFor()
  const page=await signIn(t,demoPerson(2),/\/w\//)
  // The list takes two spellings of a source as one, so they are one row.
  await (await demoApi(1)).rpc('crm_command',{token:crypto.randomUUID(),cmd:{kind:'create',name:'Spelled '+Date.now(),phone:'+20111'+String(Date.now()).slice(-7),interest:'Monthly retainer',source:'FACEBOOK'}})
  await page.goto(home+'/crm/overview')
  const links=[]
  for (const name of ['Open leads by person','All leads by source']) {
    const rows=page.locator('section').filter({has:page.getByRole('heading',{name,exact:true})}).last().getByRole('listitem')
    await rows.first().waitFor()
    assert.equal(await rows.getByRole('link').count(),await rows.count(),name+': every row opens its leads')
    links.push(...await rows.getByRole('link').evaluateAll(found=>found.map(link=>[link.getAttribute('href'),link.innerText])))
  }
  assert.ok(links.some(([address])=>address.includes('owner=none')),'the leads without an owner')
  for (const [address,count] of links) {
    await page.goto(address)
    await behind(page,'Lead pages',count)
  }

  const own=await signIn(t,demoPerson(9),/\/w\//)
  await own.goto(home)
  const tile=own.locator('#dashboard-personal-totals').getByRole('link',{name:/^Open tasks/}), open=await tile.locator('strong').innerText()
  await tile.click()
  await own.waitForURL(url=>url.search==='?state=open&mine=1')
  await behind(own,'Task list pages',open)
})

test('CRM Today, targets and the report open the lists behind their numbers',async t=>{
  const page=await signIn(t,'admin@roles.test')
  const crm='/w/'+groupWorkspace+'/crm/'
  const button=name=>page.getByRole('button',{name,exact:true})
  const fits=async name=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,name)
  // The pages that Today and the calendar replaced still open.
  for (const [old,now] of [['team-today','today'],['follow-ups','today?view=followups'],['meetings','calendar?as=meetings']]) {
    await page.goto(crm+old)
    assert.equal(page.url().split('/crm/')[1],now)
  }
  await page.getByRole('group',{name:'Show in the calendar'}).getByRole('link',{name:'Meetings',current:'true'}).waitFor()

  await page.goto(crm+'today?size=100')
  await button('New lead').click()
  const panel=page.getByRole('dialog')
  await panel.getByLabel('Full Name').fill('Waits for a call')
  await panel.getByLabel('Mobile Number').fill('+12025550197')
  await panel.getByLabel('Interested in').fill('Showroom visit')
  await panel.getByRole('button',{name:'Create lead'}).click()
  await panel.getByRole('heading',{name:'Waits for a call'}).waitFor()
  await page.goto(crm+'today?size=100')
  const tiles=page.getByRole('navigation',{name:'Priorities'}).getByRole('link')
  await tiles.first().waitFor()
  const priorities=await tiles.evaluateAll(links=>links.map(link=>({name:link.querySelector('span').innerText,count:Number(link.querySelector('strong').innerText),href:link.getAttribute('href')})))
  assert.deepEqual(priorities.map(tile=>tile.name),['Without Assignment','Without contact','Late follow-ups','High risk'])
  assert.ok(priorities.some(tile=>tile.count>0),'the check needs leads that wait')
  for (const {name,count,href} of priorities) {
    await page.goto(href)
    await page.getByRole('navigation',{name:'Priorities'}).getByRole('link',{name,current:'true'}).waitFor()
    assert.equal(await page.getByRole('region',{name:'Leads',exact:true}).getByRole('article').count(),count,name)
  }
  await page.goto(crm+'today')
  await page.getByRole('button',{name:/^Team and targets/}).click()
  const person=panel.getByRole('region',{name:'By person'}).getByRole('link').first()
  const [waits,list]=[Number(await person.innerText()),await person.getAttribute('href')]
  await person.click()
  await panel.waitFor({state:'hidden'})
  await page.waitForURL(url=>url.pathname+url.search===list)
  // One page shows ten.
  await page.goto(list+'&size=100')
  await page.getByRole('region',{name:'Leads',exact:true}).getByRole('article').first().waitFor()
  assert.equal(await page.getByRole('region',{name:'Leads',exact:true}).getByRole('article').count(),waits)

  await page.goto(crm+'overview')
  const phases=page.getByRole('navigation',{name:'Phases'}).getByRole('link')
  await phases.first().waitFor()
  const split=await phases.evaluateAll(links=>links.map(link=>({count:Number(link.querySelector('strong').innerText),href:link.getAttribute('href')})))
  await page.getByRole('heading',{name:'All leads now, '+split.reduce((sum,{count})=>sum+count,0),exact:true}).waitFor()
  await page.goto(split[0].href+'&size=100')
  await page.getByRole('article').first().waitFor()
  assert.equal(await page.getByRole('region',{name:'Leads',exact:true}).getByRole('article').count(),split[0].count)

  await page.goto(crm+'reports?period=all')
  const step=page.getByRole('listitem').filter({hasText:'New'}).filter({has:page.getByRole('link')}).first().getByRole('link')
  const received=Number(await step.innerText())
  await page.goto(await step.getAttribute('href')+'?size=100')
  await page.getByRole('article').first().waitFor()
  assert.equal(await page.getByRole('region',{name:'Leads',exact:true}).getByRole('article').count(),received)

  await page.goto(crm+'targets?period=week')
  await page.getByLabel('Amount').fill('40')
  await page.getByLabel('Note (optional)').fill('Call before noon')
  await button('Save target').click()
  await page.getByText('Target saved.',{exact:true}).waitFor()
  await page.getByText('Call before noon',{exact:true}).waitFor()
  await page.getByRole('navigation',{name:'Length of the period'}).getByRole('link',{name:'Quarter'}).click()
  await page.getByRole('heading',{name:/^Q[1-4] \d{4}$/}).waitFor()
  assert.equal(await page.getByText('Call before noon').count(),0,'a weekly target stays in its week')

  await page.goto(crm+'call-settings')
  const medium=page.getByLabel('Medium: no contact for (days)')
  await medium.fill('9')
  await button('Publish changes').click()
  await page.getByText(/no more days for medium than for high risk/).waitFor()
  await medium.fill('2')
  await button('Publish changes').click()
  await page.getByText('Workflow published.').waitFor()

  await page.setViewportSize({width:390,height:844})
  for (const slug of ['today','overview','calendar?as=meetings','targets?period=week','reports']) {
    await page.goto(crm+slug)
    await page.getByRole('heading',{level:1}).waitFor()
    await page.evaluate(()=>document.fonts.ready)
    await fits(slug)
    if (output) await page.screenshot({path:resolve(output,'phase8-'+slug.split('?')[0]+'-390.png')})
  }
  // Saved as a PDF, the report stands alone.
  await page.setViewportSize({width:760,height:1000})
  await page.emulateMedia({media:'print'})
  const content=page.getByRole('region',{name:'Workspace content'})
  await content.getByRole('heading',{level:1,name:'Report'}).waitFor()
  for (const part of [page.locator('.topbar'),content.getByText('Save as PDF'),content.getByLabel('Break down by')]) assert.equal(await part.isVisible(),false)
})
