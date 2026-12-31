import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { email,groupWorkspace,platformEmail,password,workspace } from './supabase-fixture.mjs'

const origin=new URL(process.env.PORTAL_TEST_URL ?? 'http://localhost:3216')
assert.ok(['localhost','127.0.0.1'].includes(origin.hostname))
const pick=async (page,menu,name)=>{
  await menu.click()
  await page.getByRole('menuitemradio',{name,exact:true}).click()
}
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
    assert.equal(await region.getByRole('listitem').count(),10)
    await page.getByRole('group',{name:'Rows per page'}).getByRole('link',{name:'30',exact:true}).click()
    await region.getByRole('listitem').nth(29).waitFor()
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
    assert.equal(await team.locator('[aria-live=polite]').textContent(),'This month')
    const before=(await (await fetch(new URL('/fixture-dashboard-calls',fixture))).json()).length
    await pick(page,totals.getByRole('button',{name:'Team totals dates'}),'Last 7 days')
    await page.waitForURL(url=>url.searchParams.get('range-team-totals')==='last7')
    await totals.locator('[aria-live=polite]').getByText('Last 7 days').waitFor()
    assert.equal(await team.locator('[aria-live=polite]').textContent(),'This month')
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
    await totals.getByRole('button',{name:/^Reset/}).click()
    await page.waitForURL(url=>!url.searchParams.has('range-team-totals') && url.searchParams.get('range-team-performance')==='month')
  } finally {await browser.close()}
})

test('one menu dates the whole page with one request, and sections with their own dates follow it again',async()=>{
  const {browser,page}=await signedIn(1280)
  try {
    const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.goto(new URL('/w/'+workspace+'?range-team-totals=today&taskSearch=fixture',origin).href)
    const totals=page.locator('#dashboard-team-totals')
    const dates=page.getByRole('button',{name:/^Dates: /})
    await totals.getByText('Open tasks',{exact:true}).waitFor()
    assert.match(await dates.getAttribute('aria-label'),/^Dates: This month, /)
    const calls=async()=> (await fetch(new URL('/fixture-dashboard-calls',fixture))).json()
    const before=(await calls()).length
    await pick(page,dates,'Last 30 days')
    await page.waitForURL(url=>url.searchParams.get('range')==='last30')
    await page.getByRole('button',{name:/^Dates: Last 30 days, /}).waitFor()
    assert.equal(new URL(page.url()).searchParams.has('range-team-totals'),false)
    await totals.getByRole('button',{name:/^Reset/}).waitFor({state:'detached'})
    assert.deepEqual((await calls()).slice(before).map(call=>call.name),['command_center_range_analytics'])
    await pick(page,dates,'Custom range…')
    const range=page.getByRole('form',{name:'Dates: custom range'})
    await range.getByLabel('From',{exact:true}).fill('2025-01-01')
    await range.getByText('Choose up to 93 days.').waitFor()
    assert.equal(await range.getByRole('button',{name:'Apply'}).isDisabled(),true)
    await range.getByLabel('Through',{exact:true}).fill('2025-01-31')
    await range.getByRole('button',{name:'Apply'}).click()
    await page.waitForURL(url=>url.searchParams.get('range')==='custom:2025-01-01:2025-01-31')
    await page.goBack()
    await page.getByRole('button',{name:/^Dates: Last 30 days, /}).waitFor()
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
})

test('reset dates stay reset in status links while another selection remains active',async()=>{
  const {browser,page}=await signedIn(1280)
  try {
    await page.goto(new URL('/w/'+workspace+'?range-team-totals=last7&range-team-performance=month',origin).href)
    const totals=page.locator('#dashboard-team-totals')
    await totals.getByRole('button',{name:/^Reset/}).waitFor()
    // Slow enough to choose a status before the page has drawn the reset.
    await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate',{rate:12})
    await totals.getByRole('button',{name:/^Reset/}).click()
    await page.waitForURL(url=>!url.searchParams.has('range-team-totals'))
    const status=page.locator('#dashboard-task-analytics').getByRole('button',{name:/^Status Open/})
    await status.focus()
    await page.keyboard.press('Enter')
    assert.equal(await page.getByRole('menuitem').count(),9)
    await page.getByRole('menuitem',{name:/^In review/}).press('Enter')
    await page.waitForURL(url=>url.hash==='#task-analytics')
    await page.getByRole('button',{name:/^Status In review/}).waitFor()
    const params=new URL(page.url()).searchParams
    assert.equal(params.get('status'),'review')
    assert.equal(params.has('range-team-totals'),false)
    assert.equal(params.get('range-team-performance'),'month')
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
    const other='This month'
    for (const id of ['team-totals','member-progress','task-analytics','listening-analytics','team-performance',
      'client-accounts','assigned-projects']) {
      assert.equal(await page.locator('[data-dashboard-section="'+id+'"]').getByRole('button',{name:/ dates$/}).count(),1)
    }
    const choose=name=>pick(page,totals.getByRole('button',{name:'Team totals dates'}),name)
    await fetch(new URL('/fixture-dashboard-fault?kind=fail',fixture),{method:'POST'})
    await choose('Last 7 days')
    await totals.getByRole('alert').getByText('Team totals could not be loaded').waitFor()
    await screenshot(page,'overview-failure-375')
    assert.equal(await team.locator('[aria-live=polite]').textContent(),other)
    const analyticsCalls=async()=> (await fetch(new URL('/fixture-dashboard-calls',fixture))).json()
    const failed=await analyticsCalls()
    assert.equal(failed.at(-1).name,'command_center_range_analytics')
    await totals.getByRole('button',{name:'Try again'}).click()
    await totals.getByText('Open tasks',{exact:true}).waitFor()
    assert.ok((await analyticsCalls()).slice(failed.length).some(call=>JSON.stringify(call)===JSON.stringify(failed.at(-1))))
    assert.equal(await totals.getByRole('alert').count(),0)
    assert.equal(await team.locator('[aria-live=polite]').textContent(),other)
    await fetch(new URL('/fixture-dashboard-fault?kind=delay',fixture),{method:'POST'})
    await choose('Last 30 days')
    await choose('Today')
    await page.waitForURL(url=>url.searchParams.get('range-team-totals')==='today')
    await totals.locator('[aria-live=polite]').getByText('Today').waitFor()
    assert.equal(await team.locator('[aria-live=polite]').textContent(),other)
  } finally {await browser.close()}
})

test('personal Listening follows the dates of the page without management access',async()=>{
  const {browser,page}=await signedIn(375,'light',email)
  try {
    const listening=page.locator('[data-dashboard-section="listening-activity"]')
    assert.equal(await page.locator('details[data-dashboard-section]').count(),0)
    await listening.getByText('Collection activity',{exact:true}).waitFor()
    assert.equal(await page.locator('[data-dashboard-section="team-performance"]').count(),0)
    await pick(page,page.getByRole('button',{name:/^Dates: This month/}),'Today')
    await page.waitForURL(url=>url.searchParams.get('range')==='today')
    await page.getByRole('button',{name:/^Dates: Today/}).waitFor()
    // Personal listening counts per day, so one day still has its date.
    await listening.getByText(/^[A-Z][a-z]{2} \d+, 1 signals$/).waitFor({state:'attached'})
    await listening.getByText('Collection activity',{exact:true}).waitFor()
  } finally {await browser.close()}
})

test('task display units preserve duration filter and render on narrow list and board',async()=>{
  const {browser,page}=await signedIn(320,'dark')
  try {
    const failures=[]
    page.on('pageerror',error=>failures.push(error.message))
    page.on('console',message=>{
      if(/hydration failed|hydrated but|didn't match/i.test(message.text())) failures.push(message.text())
    })
    await page.goto(new URL('/w/'+workspace+'/operations/tasks?duration=atLeast&unit=minutes&minimum=25',origin).href)
    const list=page.getByRole('table',{name:'Task list'})
    await list.getByText('Fixture task',{exact:true}).waitFor()
    await list.getByText('1 h 30 m',{exact:true}).waitFor()
    const filters=page.getByRole('search',{name:'Task filters'})
    const minimum=filters.getByRole('textbox',{name:'Minimum duration',exact:true})
    await minimum.fill('26')
    await page.getByRole('combobox',{name:'Display time in'}).click()
    await page.getByRole('option',{name:'Hours',exact:true,selected:false}).click()
    await page.waitForURL(url=>url.searchParams.get('display')==='hours')
    assert.equal(new URL(page.url()).searchParams.get('minimum'),'25')
    await list.getByText('1.5 h',{exact:true}).waitFor()
    assert.equal(await minimum.inputValue(),'26')
    await minimum.fill('25')
    await page.getByRole('combobox',{name:'Duration unit',exact:true}).click()
    await page.getByRole('option',{name:'Hours',exact:true,selected:false}).click()
    await page.getByRole('button',{name:'Apply filters'}).click()
    await page.waitForURL(url=>url.searchParams.get('unit')==='hours' && url.searchParams.get('minimumSeconds')==='1500')
    assert.equal(new URL(page.url()).searchParams.get('display'),'hours')
    await screenshot(page,'tasks-dark-320')
    await page.getByRole('link',{name:'Board',exact:true}).click()
    const board=page.getByRole('region',{name:'Task board',exact:true})
    await board.getByText('Fixture task',{exact:true}).waitFor()
    await board.getByText(/Logged time · 1.5 h/).waitFor()
    assert.equal(await minimum.count(),1)
    assert.deepEqual(failures,[])
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  } finally {await browser.close()}
})


test('Task Time and Time Log use display units while CSV retains canonical seconds',async()=>{
  const {browser,page}=await signedIn(320)
  try {
    await page.goto(new URL('/w/'+workspace+'/operations/time?period=all&report=tasks&display=hours',origin).href)
    await page.getByRole('heading',{name:'Task time',exact:true}).waitFor()
    const tasks=page.getByRole('region',{name:'Saved task time table'})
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
    // The counts are there at once. The list and its filters open on request, and keep the dates.
    await analytics.getByRole('button',{name:/^Status Open/}).waitFor()
    assert.equal(await table.count(),0)
    await analytics.getByRole('link',{name:'Show the list'}).click()
    await table.getByText('1 h 30 m',{exact:true}).waitFor()
    await analytics.getByRole('combobox',{name:'Duration',exact:true}).click()
    await page.getByRole('option',{name:'At least',exact:true}).click()
    await analytics.getByRole('combobox',{name:'Duration unit'}).click()
    await page.getByRole('option',{name:'Hours',exact:true}).click()
    await analytics.getByLabel('Minimum duration').fill('2')
    await analytics.getByRole('button',{name:'Apply filters'}).click()
    await analytics.getByText('No matching assignments').waitFor()
    await analytics.getByRole('combobox',{name:'Duration unit'}).click()
    await page.getByRole('option',{name:'Days',exact:true}).click()
    await analytics.getByRole('button',{name:'Apply filters'}).click()
    await page.waitForURL(url=>url.searchParams.get('minimumSeconds')==='7200')
    await analytics.getByRole('link',{name:'Clear filters'}).click()
    await table.getByText('Analytics fixture task',{exact:true}).waitFor()
    await analytics.getByLabel('Task title').fill('not present')
    await analytics.getByRole('button',{name:'Apply filters'}).click()
    await analytics.getByText('No matching assignments').waitFor()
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
    await invite.getByRole('combobox',{name:'Workspace',exact:true}).click()
    await page.getByRole('option',{name:'Search fixture workspace',exact:true}).click()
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

test('Platform workspace invitations keep identity and reset scoped choices on workspace changes',async()=>{
  const {browser,page}=await signedIn()
  try {
    await page.goto(new URL('/platform',origin).href)
    await page.getByRole('link',{name:'Invite workspace member'}).click()
    await page.getByRole('heading',{name:'Invite workspace member'}).waitFor()
    const choose=async(name,label)=>{
      await page.getByRole('combobox',{name,exact:true}).click()
      await page.getByRole('option',{name:label,exact:true}).click()
    }
    const search=page.getByRole('searchbox',{name:'Find a workspace'})
    const queries=[]
    page.on('request',request=>{
      const url=new URL(request.url())
      if (url.pathname==='/api/platform/invitation-workspaces') queries.push(url.searchParams)
    })
    await page.getByRole('button',{name:'Next workspaces'}).click()
    await page.getByRole('combobox',{name:'Workspace',exact:true}).click()
    await page.getByRole('option',{name:'West 31'}).waitFor()
    await page.keyboard.press('Escape')
    assert.ok(queries[0].get('after'))
    await page.getByRole('button',{name:'Previous workspaces'}).click()
    await search.fill('No')
    await search.fill('No matches')
    await page.getByText('No matching workspaces').waitFor()
    assert.deepEqual(queries.map(params=>params.get('q')),['','No matches'])
    await search.fill('Invitation')
    await choose('Workspace','Invitation fixture workspace')
    await page.waitForURL(url=>url.searchParams.get('workspace')===groupWorkspace)
    await page.getByLabel('Full name').fill('Fictional workspace invitee')
    await page.getByLabel('Sign-in email').fill('workspace-invitee@fixture.test')
    await choose('Department',/^Quality assurance/)
    await page.getByRole('button',{name:'Show reporting managers'}).click()
    await page.getByRole('option',{name:/Fixture manager/}).click()
    await page.getByRole('checkbox',{name:/Campaign reviewers/}).check()
    await choose('Workspace','Search fixture workspace')
    await page.waitForURL(url=>url.searchParams.get('workspace')===workspace)
    assert.equal(await page.getByLabel('Full name').inputValue(),'Fictional workspace invitee')
    assert.equal(await page.getByRole('checkbox',{name:/Campaign reviewers/}).count(),0)
    assert.doesNotMatch(await page.getByRole('combobox',{name:'Reports to',exact:true}).inputValue(),/Fixture manager/)
    await choose('Workspace','Invitation fixture workspace')
    await page.getByRole('checkbox',{name:/Campaign reviewers/}).waitFor()
    assert.ok(!await page.getByRole('checkbox',{name:/Campaign reviewers/}).isChecked())
    await choose('Department',/^Quality assurance/)
    await page.getByRole('button',{name:'Show reporting managers'}).click()
    await page.getByRole('option',{name:/Fixture manager/}).click()
    await page.getByRole('checkbox',{name:/Campaign reviewers/}).check()
    await choose('Delivery','Copy a private setup link')
    // A refused form keeps the group and the delivery too.
    await page.getByLabel('Sign-in email').fill(platformEmail)
    await page.getByRole('button',{name:'Create invitation'}).click()
    await page.getByText('That email already belongs to a member of this workspace or a Super Admin.',{exact:true}).waitFor()
    assert.ok(await page.getByRole('checkbox',{name:/Campaign reviewers/}).isChecked())
    assert.match(await page.getByRole('combobox',{name:'Delivery',exact:true}).innerText(),/Copy a private setup link/)
    await page.getByLabel('Sign-in email').fill('workspace-invitee@fixture.test')
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390)
    await screenshot(page,'platform-workspace-invitation')
    await page.getByRole('button',{name:'Create invitation'}).click()
    const link=page.getByLabel('Private setup link')
    await link.waitFor()
    assert.match(await link.inputValue(),/\/join\?invite=[a-f0-9]{64}$/)
  } finally {await browser.close()}
})

test('Pending invitations distinguish mail acceptance from setup and confirm a page selection',async()=>{
  const {browser,page}=await signedIn(320,'dark')
  try {
    // Simulate a browser whose ICU joins medium dates and short times with "at".
    const hydration=[]
    page.on('pageerror',error=>hydration.push(error.message))
    await page.addInitScript(()=>{
      // A late invitation response must not displace an already visible directory.
      window.directoryMoved=false
      let top
      function inspectDirectory(){
        const box=document.getElementById('platform-workspaces')?.getClientRects()[0]
        if(box) {
          const next=box.top+scrollY
          if(top!==undefined && Math.abs(next-top)>1) window.directoryMoved=true
          top=next
        }
        if(box && document.getElementById('pending-invitations')) return
        requestAnimationFrame(inspectDirectory)
      }
      requestAnimationFrame(inspectDirectory)
      const proto=Intl.DateTimeFormat.prototype
      const {get}=Object.getOwnPropertyDescriptor(proto,'format')
      Object.defineProperty(proto,'format',{configurable:true,get(){
        const format=get.call(this)
        const {dateStyle,timeStyle,timeZone}=this.resolvedOptions()
        if(dateStyle!=='medium'||timeStyle!=='short'||timeZone!=='Africa/Cairo')return format
        return value=>format(value).replace(/(\d{4}), /,'$1 at ')
      }})
    })
    await page.goto(new URL('/platform?invitationQuery=pending-fixture&invitationNotice=cancelled',origin).href)
    const list=page.locator('#pending-invitations')
    await list.getByText('Email accepted by mail service').waitFor()
    await page.getByRole('heading',{name:'Workspaces',exact:true}).waitFor()
    assert.equal(await page.evaluate(()=>window.directoryMoved),false)
    assert.equal(await list.getByText('Awaiting acceptance').count(),2)
    assert.doesNotMatch(await list.innerText(),/Invitation date unavailable|Invitation deleted|Pending · Accepted/)
    const select=list.getByRole('checkbox',{name:'Select all on this page'})
    await select.check()
    await list.getByText('2 selected').waitFor()
    assert.deepEqual(hydration,[])
    const dates=await list.locator('time').allTextContents()
    assert.equal(dates.length,3)
    for(const date of dates) assert.match(date,/^[A-Z][a-z]{2} [0-9]{1,2}, [0-9]{4}, [0-9]{1,2}:[0-9]{2} [AP]M$/)
    await list.getByRole('button',{name:'Delete selected invitations'}).click()
    const dialog=page.getByRole('alertdialog')
    await dialog.getByText(/pending-fixture1@fixture.test/).waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    assert.ok(await select.isChecked())
    for(const width of [320,1024]) {
      await page.setViewportSize({width,height:780})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      await list.scrollIntoViewIfNeeded()
      await screenshot(page,'pending-'+width)
    }
    await list.getByRole('button',{name:'Delete selected invitations'}).click()
    await dialog.getByRole('button',{name:'Delete selected invitations'}).click()
    await list.getByText('2 invitations deleted. The setup links are no longer valid.').waitFor()
    await list.getByText('No invitations match these filters.').waitFor()
    assert.equal(await list.getByRole('listitem').count(),0)
  } finally {await browser.close()}
})
