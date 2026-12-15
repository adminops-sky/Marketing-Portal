import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { email,platformEmail,password,workspace } from './supabase-fixture.mjs'

const origin=new URL(process.env.PORTAL_TEST_URL ?? 'http://localhost:3216')
assert.ok(['localhost','127.0.0.1'].includes(origin.hostname))
const fixture=new URL('http://127.0.0.1:'+(process.env.PORTAL_FIXTURE_PORT ?? '54328'))
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright')

async function screenshot(page,name) {
  const folder=process.env.PORTAL_TEST_SCREENSHOTS
  if (!folder) return
  await mkdir(folder,{recursive:true})
  await page.screenshot({path:resolve(folder,name+'.png')})
}

async function signedIn(width=390,scheme='light',account=platformEmail) {
  const browser=await chromium.launch({channel:'chromium'})
  const page=await browser.newPage({viewport:{width,height:780},colorScheme:scheme})
  await page.goto(new URL('/login',origin).href)
  await page.getByLabel('Email').fill(account)
  await page.getByLabel('Password',{exact:true}).fill(password)
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await page.waitForURL(url=>url.pathname==='/w/'+workspace)
  return {browser,page}
}

test('Super Admin uses scoped row removal and gets a separate ownership transfer control',async()=>{
  const {browser,page}=await signedIn()
  try {
    await page.goto(new URL('/platform/users?workspace='+workspace,origin).href)
    await page.getByRole('heading',{name:/fixture workspace users/i}).waitFor()
    for (const role of ['owner','admin','md','head','manager','lead','member','viewer','analyst','super_admin']) {
      await page.getByRole('button',{name:'More actions for Fixture '+role}).click()
      await page.getByRole('button',{name:'Remove workspace access for Fixture '+role}).waitFor()
      await page.keyboard.press('Escape')
    }
    await page.getByRole('button',{name:'More actions for Fixture owner'}).click()
    await page.getByRole('button',{name:'Remove workspace access for Fixture owner'}).click()
    await page.getByText('If this is the last active owner, select a successor before removing access.').waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('button',{name:'More actions for Fixture viewer'}).click()
    await page.getByRole('button',{name:'Remove workspace access for Fixture viewer'}).click()
    const dialog=page.getByRole('alertdialog',{name:'Remove from workspace'})
    await dialog.getByText(/Their account and work history stay intact/).waitFor()
    await dialog.getByRole('button',{name:'Remove from workspace',exact:true}).click()
    await page.getByText('Workspace access removed.',{exact:true}).waitFor()
    assert.equal(await page.getByRole('button',{name:'More actions for Fixture viewer'}).count(),0)
  } finally {await browser.close()}
})

test('user logs paginate, filter and hide records on narrow and wide layouts',async()=>{
  const {browser,page}=await signedIn(320,'dark')
  try {
    await page.goto(new URL('/platform/logs',origin).href)
    await page.getByText('110 matching events').waitFor()
    const region=page.getByRole('region',{name:'Activity records'})
    assert.equal(await region.getByRole('listitem').count(),30)
    assert.ok(await region.evaluate(element=>element.scrollHeight>element.clientHeight))
    await screenshot(page,'logs-dark-320')
    for (const width of [320,375,768,1024,1440]) {
      await page.setViewportSize({width,height:780})
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),String(width))
    }
    await page.emulateMedia({colorScheme:'light'})
    await screenshot(page,'logs-light-1440')
    await page.getByRole('link',{name:'Older events'}).click()
    await page.getByText(/workspace-log-30@/).waitFor()
    await page.getByRole('link',{name:'Newest events'}).click()
    await page.getByLabel('User or actor email').fill('workspace-log-0@')
    await page.getByRole('button',{name:'Apply filters'}).click()
    await page.getByText('1 matching event',{exact:true}).waitFor()
    await page.getByRole('button',{name:/Remove Workspace access removed log/}).click()
    await page.getByRole('alertdialog').getByRole('button',{name:'Remove',exact:true}).click()
    await page.getByRole('link',{name:'Removed',exact:true}).click()
    await page.getByText('1 matching event',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Restore'}).click()
    await page.getByText('Log restored.').waitFor()
  } finally {await browser.close()}
})

test('changing one dashboard section fetches only that range and preserves the other selection',async()=>{
  const {browser,page}=await signedIn(320)
  try {
    const base=new URL('/w/'+workspace+'?range-team-performance=month',origin)
    await page.goto(base.href)
    const totals=page.locator('[data-dashboard-section="team-totals"]')
    const team=page.locator('[data-dashboard-section="team-performance"]')
    await totals.getByText('Open tasks',{exact:true}).waitFor()
    await team.getByRole('heading',{name:'Team performance',exact:true}).waitFor()
    const assigned=await team.locator('[aria-live=polite]').textContent()
    const before=(await (await fetch(new URL('/fixture-dashboard-calls',fixture))).json()).length
    await totals.getByRole('combobox',{name:'Team totals preset'}).click()
    await page.getByRole('option',{name:'Last 7 days'}).click()
    await totals.getByRole('button',{name:'Apply',exact:true}).click()
    await page.waitForURL(url=>url.searchParams.get('range-team-totals')==='last7')
    await totals.getByText('Open tasks',{exact:true}).waitFor()
    assert.equal(await team.locator('[aria-live=polite]').textContent(),assigned)
    const calls=await (await fetch(new URL('/fixture-dashboard-calls',fixture))).json()
    assert.equal(calls.length-before,1)
    assert.equal(calls.at(-1).name,'command_center_range_analytics')
    const overflow=await page.evaluate(()=>({
      viewport:innerWidth,width:document.documentElement.scrollWidth,
      outside:[...document.querySelectorAll('main *')].map(element=>({name:element.localName,style:element.className,
        end:Math.round(element.getBoundingClientRect().right)})).filter(item=>item.end>innerWidth+2).slice(0,18),
    }))
    assert.ok(overflow.width<=overflow.viewport,JSON.stringify(overflow))
    await screenshot(page,'dashboard-light-320')
    await page.setViewportSize({width:1440,height:850})
    await page.emulateMedia({colorScheme:'dark'})
    await screenshot(page,'dashboard-dark-1440')
    await totals.getByRole('button',{name:'Reset'}).click()
    await page.waitForURL(url=>!url.searchParams.has('range-team-totals') && url.searchParams.get('range-team-performance')==='month')
  } finally {await browser.close()}
})

test('a dashboard section retries a failure without overwriting other sections or applying stale selections',async()=>{
  const {browser,page}=await signedIn(375)
  try {
    await page.goto(new URL('/w/'+workspace+'?range-team-performance=month',origin).href)
    const totals=page.locator('[data-dashboard-section="team-totals"]')
    const team=page.locator('[data-dashboard-section="team-performance"]')
    await totals.getByText('Open tasks',{exact:true}).waitFor()
    await team.getByRole('heading',{name:'Team performance',exact:true}).waitFor()
    const other=await team.locator('[aria-live=polite]').textContent()
    for (const id of ['team-totals','member-progress','task-analytics','listening-analytics','team-performance',
      'client-accounts','assigned-projects','management-advisor']) {
      assert.equal(await page.locator('[data-dashboard-section="'+id+'"]').getByRole('combobox').first().count(),1)
    }
    const choose=async label=>{
      await totals.getByRole('combobox',{name:'Team totals preset'}).click()
      await page.getByRole('option',{name:label,exact:true}).click()
      await totals.getByRole('button',{name:'Apply',exact:true}).click()
    }
    await fetch(new URL('/fixture-dashboard-fault?kind=fail',fixture),{method:'POST'})
    await choose('Last 7 days')
    await totals.getByRole('alert').getByText(/could not load/).waitFor()
    assert.equal(await team.locator('[aria-live=polite]').textContent(),other)
    await totals.getByRole('button',{name:'Apply',exact:true}).click()
    await totals.getByText('Open tasks',{exact:true}).waitFor()
    await fetch(new URL('/fixture-dashboard-fault?kind=delay',fixture),{method:'POST'})
    await choose('Last 30 days')
    await choose('Today')
    await page.waitForURL(url=>url.searchParams.get('range-team-totals')==='today')
    await totals.getByText('Open tasks',{exact:true}).waitFor()
    assert.equal(await team.locator('[aria-live=polite]').textContent(),other)
  } finally {await browser.close()}
})

test('personal Listening can refresh its own range without management access',async()=>{
  const {browser,page}=await signedIn(375,'light',email)
  try {
    const listening=page.locator('[data-dashboard-section="listening-activity"]')
    await listening.getByText('Collection activity',{exact:true}).waitFor()
    assert.equal(await page.locator('[data-dashboard-section="team-performance"]').count(),0)
    await listening.getByRole('combobox',{name:'Listening activity preset'}).click()
    await page.getByRole('option',{name:'Today',exact:true}).click()
    await listening.getByRole('button',{name:'Apply',exact:true}).click()
    await page.waitForURL(url=>url.searchParams.get('range-listening-activity')==='today')
    await listening.getByText('Collection activity',{exact:true}).waitFor()
  } finally {await browser.close()}
})

test('task display units preserve duration filter and render on narrow list and board',async()=>{
  const {browser,page}=await signedIn(320,'dark')
  try {
    await page.goto(new URL('/w/'+workspace+'/operations/tasks?duration=atLeast&unit=minutes&minimum=25',origin).href)
    await page.getByText('Fixture task',{exact:true}).waitFor()
    await page.getByText('1 h 30 m',{exact:true}).waitFor()
    await page.getByRole('combobox',{name:'Display time in'}).click()
    await page.getByRole('option',{name:'Hours',exact:true}).click()
    await page.waitForURL(url=>url.searchParams.get('display')==='hours')
    assert.equal(new URL(page.url()).searchParams.get('minimum'),'25')
    await page.getByText('1.5 h',{exact:true}).waitFor()
    await page.getByRole('combobox',{name:'Duration unit',exact:true}).click()
    await page.getByRole('option',{name:'Hours',exact:true}).click()
    await page.getByRole('button',{name:'Apply time filters'}).click()
    await page.waitForURL(url=>url.searchParams.get('unit')==='hours' && url.searchParams.get('minimumSeconds')==='1500')
    assert.equal(new URL(page.url()).searchParams.get('display'),'hours')
    await screenshot(page,'tasks-dark-320')
    await page.getByRole('link',{name:'Board',exact:true}).click()
    await page.getByText('Fixture task',{exact:true}).waitFor()
    await page.getByText(/Logged time · 1.5 h/).waitFor()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  } finally {await browser.close()}
})


test('Task Time and Time Log use display units while CSV retains canonical seconds',async()=>{
  const {browser,page}=await signedIn(320)
  try {
    await page.goto(new URL('/w/'+workspace+'/operations/time?period=all&report=tasks&display=hours',origin).href)
    await page.getByRole('heading',{name:'Task time',exact:true}).waitFor()
    const tasks=page.getByRole('region',{name:'Saved task time'})
    await tasks.getByText('1.5 h',{exact:true}).first().waitFor()
    const exportTasks=await page.getByRole('link',{name:'Export CSV'}).getAttribute('href')
    const taskCsv=await page.request.get(new URL(exportTasks,origin).href)
    assert.equal(taskCsv.status(),200)
    const taskBody=await taskCsv.text()
    assert.ok(taskBody.includes('"Logged seconds","Approved seconds"'))
    assert.ok(taskBody.includes('"Fixture task","1","5400","5400"'))
    await page.getByRole('link',{name:'View time log'}).click()
    await page.getByRole('heading',{name:'Time log',exact:true}).waitFor()
    await page.getByRole('row',{name:/Fixture time entry/}).getByText('1.5 h',{exact:true}).first().waitFor()
    const exportLog=await page.getByRole('link',{name:'Export CSV'}).getAttribute('href')
    const logCsv=await page.request.get(new URL(exportLog,origin).href)
    assert.equal(logCsv.status(),200)
    assert.ok((await logCsv.text()).includes(',"5400","approved"'))
    await screenshot(page,'time-log-light-320')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  } finally {await browser.close()}
})

test('Task analytics filters tracked time in equivalent units and resets without changing the date range',async()=>{
  const {browser,page}=await signedIn(320,'dark')
  try {
    await page.goto(new URL('/w/'+workspace+'?range-task-analytics=last7',origin).href)
    const analytics=page.locator('[data-dashboard-section="task-analytics"]')
    const table=analytics.getByRole('table',{name:'Current task assignments'})
    await table.getByText('1 h 30 m',{exact:true}).waitFor()
    await analytics.getByRole('combobox',{name:'Duration',exact:true}).click()
    await page.getByRole('option',{name:'At least',exact:true}).click()
    await analytics.getByRole('combobox',{name:'Duration unit'}).click()
    await page.getByRole('option',{name:'Hours',exact:true}).click()
    await analytics.getByLabel('Minimum duration').fill('2')
    await analytics.getByRole('button',{name:'Apply filters'}).click()
    await analytics.getByText('No assignments match these filters.').waitFor()
    await analytics.getByRole('combobox',{name:'Duration unit'}).click()
    await page.getByRole('option',{name:'Days',exact:true}).click()
    await analytics.getByRole('button',{name:'Apply filters'}).click()
    await page.waitForURL(url=>url.searchParams.get('minimumSeconds')==='7200')
    await analytics.getByRole('link',{name:'Reset duration'}).click()
    await table.getByText('Analytics fixture task',{exact:true}).waitFor()
    await analytics.getByLabel('Task title').fill('not present')
    await analytics.getByRole('button',{name:'Apply filters'}).click()
    await analytics.getByText('No assignments match these filters.').waitFor()
    await analytics.getByLabel('Task title').fill('fixture')
    await analytics.getByRole('button',{name:'Apply filters'}).click()
    await table.getByText('Analytics fixture task',{exact:true}).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('range-task-analytics'),'last7')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await screenshot(page,'task-analytics-dark-320')
  } finally {await browser.close()}
})

test('an active invite opened by a different account preserves the link while switching sign-in',async()=>{
  const {browser,page}=await signedIn()
  const invite='f'.repeat(64)
  try {
    await page.goto(new URL('/join?invite='+invite,origin).href)
    await page.getByRole('alert').getByText(/This link is active/).waitFor()
    assert.equal(await page.getByRole('button',{name:'Join workspace',exact:true}).count(),0)
    await page.getByRole('button',{name:'Sign in with a different account'}).click()
    await page.waitForURL(url=>url.pathname==='/login' && url.searchParams.get('invite')===invite)
  } finally {await browser.close()}
})

test('the platform can remove an unused email setup account only with typed confirmation',async()=>{
  const {browser,page}=await signedIn(320)
  const email='unfinished-setup@fixture.test'
  try {
    await page.goto(new URL('/platform/users',origin).href)
    await page.getByRole('button',{name:'Remove setup account for '+email}).click()
    const dialog=page.getByRole('alertdialog',{name:'Remove setup account'})
    const remove=dialog.getByRole('button',{name:'Remove setup account',exact:true})
    assert.ok(await remove.isDisabled())
    await dialog.getByLabel('Type '+email+' to confirm').fill(email)
    await remove.click()
    await page.getByText('Setup account removed and invitation closed.').waitFor()
    assert.equal(await page.getByRole('button',{name:'Remove setup account for '+email}).count(),0)
  } finally {await browser.close()}
})

test('Super Admin invitations support both private links and setup email',async()=>{
  const {browser,page}=await signedIn()
  try {
    await page.goto(new URL('/platform/users',origin).href)
    await page.getByRole('button',{name:'Invite Super Admin',exact:true}).click()
    const invite=page.getByRole('dialog',{name:'Invite Super Admin'})
    await invite.getByLabel('Full name').fill('Synthetic invited administrator')
    await invite.getByLabel('Sign-in email').fill('synthetic-invited-admin@fixture.test')
    await invite.getByRole('combobox',{name:'Delivery'}).click()
    await page.getByRole('option',{name:'Copy a private setup link'}).click()
    await invite.getByRole('button',{name:'Create invitation'}).click()
    const privateLink=invite.getByLabel('Private setup link')
    await privateLink.waitFor({timeout:7000})
    assert.match(await privateLink.inputValue(),/\/join\?invite=[a-f0-9]{64}$/)
    assert.equal(await invite.getByRole('alert').count(),0)
    assert.equal(await invite.getByLabel('Full name').inputValue(),'Synthetic invited administrator')
    await invite.getByRole('combobox',{name:'Delivery'}).click()
    await page.getByRole('option',{name:'Send setup email'}).click()
    await invite.getByRole('button',{name:'Create invitation'}).click()
    await invite.getByText(/Email accepted for delivery/).waitFor({timeout:7000}).catch(async error=>{
      throw new Error('Legacy invitation form: '+await invite.innerText(),{cause:error})
    })
  } finally {await browser.close()}
})
