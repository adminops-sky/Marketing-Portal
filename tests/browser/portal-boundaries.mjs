import assert from 'node:assert/strict'
import { test } from 'node:test'
import axe from 'axe-core'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { email, password, platformEmail, groupMember, workspace, legacyWorkspace, missingLevelWorkspace, largeWorkspace,
  groupWorkspace, groupSchemaWorkspace, groupRetryWorkspace, demoId, demoPerson, demoWorkspace, agents } from './supabase-fixture.mjs'

const origin = new URL(process.env.PORTAL_TEST_URL ?? 'http://localhost:3216')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(origin.hostname))
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href : 'playwright')
const output=process.env.PORTAL_TEST_SCREENSHOTS
const breakRead=(name='')=>fetch('http://127.0.0.1:'+(process.env.PORTAL_FIXTURE_PORT ?? 54328)+'/fixture-broken-read?name='+name,{method:'POST'})

async function signedIn(t,account=platformEmail,home=workspace) {
  const browser=await chromium.launch({channel:'chromium'})
  t.after(()=>browser.close())
  const page=await browser.newPage({baseURL:origin.href,reducedMotion:'reduce'})
  page.setDefaultTimeout(6000)
  await page.goto('/login')
  await page.getByLabel('Email').fill(account)
  await page.getByLabel('Password',{exact:true}).fill(password)
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await page.waitForURL('/w/'+home)
  return page
}

for (const wid of [legacyWorkspace,missingLevelWorkspace]) {
  test('incomplete permission schema blocks workspace '+wid,async t=>{
    const page=await signedIn(t,email)
    await page.goto('/w/'+wid+'/operations/projects')
    await page.getByText(/needs a database update/).waitFor()
    assert.equal(await page.getByText('Launch project').count(),0)
  })
}

test('a failed read keeps the menu, and Try again asks the database again',async t=>{
  const page=await signedIn(t)
  t.after(()=>breakRead())
  await breakRead('signals')
  await page.goto('/w/'+workspace+'/listening/signals')
  await page.getByRole('heading',{name:'This page couldn’t load'}).waitFor({timeout:20_000})
  await page.getByRole('navigation',{name:'Workspace navigation'}).waitFor()
  if (output) await page.screenshot({path:resolve(output,'failed-read.png')})
  await breakRead()
  await page.getByRole('button',{name:'Try again'}).click()
  await page.getByRole('heading',{name:'Signals',exact:true}).waitFor()
})

test('Try again brings back a page when a part of its code did not arrive',async t=>{
  const page=await signedIn(t)
  let blocked=true
  await page.route('**/_next/static/chunks/**',async route=>{
    const response=await route.fetch(), body=await response.text()
    return blocked && body.includes('Compare members') ? route.abort() : route.fulfill({response,body})
  })
  await page.reload()
  await page.getByRole('heading',{name:'This page couldn’t load'}).waitFor()
  blocked=false
  await page.getByRole('button',{name:'Try again'}).click()
  await page.getByRole('region',{name:'Task activity chart'}).waitFor()
  // Late chunks may still be on their way when the browser closes.
  await page.unrouteAll({behavior:'ignoreErrors'})
})

test('database trouble during the account check keeps the person on their page',async t=>{
  const page=await signedIn(t)
  t.after(()=>breakRead())
  const projects='/w/'+workspace+'/operations/projects?q=launch'
  for (const [read,address,heading] of [['my_account_approval',projects,'Projects'],['portal_workspace_context',projects,'Projects'],['portal_entry_workspace','/',null]]) {
    await breakRead(read)
    await page.goto(address)
    await page.getByRole('heading',{name:'This page couldn’t load'}).waitFor({timeout:20_000})
    assert.equal(new URL(page.url()).pathname+new URL(page.url()).search,address,read)
    await breakRead()
    await page.getByRole('button',{name:'Try again'}).click()
    if (heading) await page.getByRole('heading',{name:heading,exact:true}).waitFor()
    else await page.waitForURL('**/w/**')
  }
})

test('member cannot open staff and admin retains platform identity on topic settings',async t=>{
  const member=await signedIn(t,email)
  // A demo is offered only to somebody who can create one.
  await member.getByRole('button',{name:/Switch workspace/}).click()
  await member.locator('.workspace-menu').waitFor()
  assert.equal(await member.locator('.workspace-menu').getByText('Demo workspace').count(),0)
  await member.goto('/w/'+workspace+'/settings/team')
  await member.getByRole('heading',{name:'Page unavailable'}).waitFor()
  const page=await signedIn(t)
  await page.goto('/w/'+workspace+'/settings/notifications')
  await page.getByRole('heading',{name:'Notification topics'}).waitFor()
  await page.getByText('Super Admin',{exact:true}).first().waitFor()
  assert.equal(await page.locator('nav[aria-label="Workspace navigation"] [aria-current]').count(),0)
  assert.equal(await page.locator('[data-overview]').count(),0)
})

test('permission groups distinguish a missing RPC, an empty catalog and a recoverable failure',async t=>{
  const page=await signedIn(t)
  const roles=wid=>'/w/'+wid+'/settings/roles'
  await page.goto(roles(groupSchemaWorkspace))
  await page.getByText(/Permission groups require a workspace database update/).waitFor()
  assert.equal(await page.getByRole('button',{name:'Create group'}).count(),0)
  await page.goto(roles(workspace))
  await page.getByText(/No groups yet/).waitFor()
  await page.goto(roles(groupRetryWorkspace))
  const failure=page.getByRole('status').filter({hasText:'Permission groups could not load'})
  assert.match(await failure.innerText(),/Reference [a-f0-9]{8}/)
  await failure.getByRole('button',{name:'Retry loading groups'}).click()
  await page.getByText('Campaign reviewers',{exact:true}).waitFor()

  const owner=await signedIn(t,'owner@roles.test')
  await owner.goto(roles(groupWorkspace))
  await owner.getByText('Campaign reviewers',{exact:true}).waitFor()
  const admin=await signedIn(t,'admin@roles.test')
  await admin.goto(roles(groupWorkspace))
  await admin.getByRole('heading',{name:'Workspace roles',exact:true}).waitFor()
  await admin.getByRole('button',{name:'Create group'}).waitFor()
  await admin.getByRole('button',{name:'Roles and groups for Fixture administrator'}).click()
  const editor=admin.getByRole('dialog')
  await editor.getByRole('checkbox',{name:'Campaign reviewers'}).check()
  await editor.getByRole('button',{name:'Save assignments'}).click()
  await editor.waitFor({state:'hidden'})
  await admin.reload()
  await admin.getByRole('region',{name:'Administrator assignments'}).getByText('Campaign reviewers',{exact:true}).waitFor()
})

test('a platform page that became empty goes back to the first one and keeps the rest of the address',async t=>{
  const page=await signedIn(t)
  await page.goto('/platform?page=2&approvalPage=3&invitationStatus=failed')
  await page.waitForURL(url=>url.search==='?invitationStatus=failed' && url.hash==='#pending-accounts')
  await page.getByRole('heading',{name:'Platform administration'}).waitFor()
  await page.getByRole('link',{name:'Search fixture workspace',exact:true}).waitFor()
})

test('time note retains the selected duration display after save',async t=>{
  const page=await signedIn(t)
  await page.goto('/w/'+workspace+'/operations/time?display=hours')
  await page.getByRole('button',{name:/Entry details for/}).first().click()
  await page.getByText('Add a note',{exact:true}).click()
  await page.getByLabel('Feedback').fill('Synthetic note')
  await page.getByRole('button',{name:'Add note',exact:true}).click()
  await page.waitForURL(url=>url.searchParams.has('timeNotice'))
  assert.equal(new URL(page.url()).searchParams.get('timeNotice'),'saved')
  assert.equal(new URL(page.url()).searchParams.get('display'),'hours')
})

test('project directory can reach project 101',async t=>{
  const page=await signedIn(t,email)
  await page.goto('/w/'+largeWorkspace+'/operations/projects?size=100')
  await page.getByText('Project 001',{exact:true}).waitFor()
  await page.getByRole('link',{name:'Next',exact:true}).click()
  await page.getByText('Project 101',{exact:true}).waitFor()
})

test('long bilingual notification history keeps records and paging reachable',async t=>{
  const page=await signedIn(t)
  await page.addInitScript(axe.source)
  await page.goto('/notifications?type=task')
  const list=page.getByRole('list',{name:'Notifications',exact:true})
  await list.waitFor()
  const older=page.getByRole('link',{name:'Older notifications'})
  const failures=[]
  for (const colorScheme of ['light','dark']) {
    await page.emulateMedia({colorScheme})
    for (const [width,height] of [[320,480],[375,760],[390,780],[768,320],[1024,768],[1440,900],[1920,1080]]) {
      await page.setViewportSize({width,height})
      if (width===390) {
        const violations=await page.evaluate(async()=>{
          const result=await window.axe.run({runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']})
          return result.violations.filter(v=>['serious','critical'].includes(v.impact)).map(v=>[v.id,v.nodes.length])
        })
        assert.deepEqual(violations,[],colorScheme+' inbox accessibility')
      }
      await list.focus()
      await page.keyboard.press('End')
      await page.waitForTimeout(180)
      const metrics=await list.evaluate(el=>({
        scroll:el.scrollHeight,top:el.scrollTop,height:el.clientHeight,overflow:document.documentElement.scrollWidth-innerWidth,
        lastTop:el.lastElementChild.getBoundingClientRect().top,
        dateBottom:[...el.querySelectorAll('li:has(> time:only-child)')].at(-1).getBoundingClientRect().bottom,
        last:el.lastElementChild.getBoundingClientRect().bottom,bottom:el.getBoundingClientRect().bottom,
      }))
      if (output) await page.screenshot({path:resolve(output,'history-'+colorScheme+'-'+width+'.png'),fullPage:true})
      if (metrics.overflow>0 || metrics.lastTop+1<metrics.dateBottom || metrics.last>metrics.bottom+2 || !metrics.height) failures.push({width,height,colorScheme,...metrics})
      await older.scrollIntoViewIfNeeded()
      if (!await older.evaluate(el=>{const box=el.getBoundingClientRect();return box.top>=0 && box.bottom<=innerHeight})) failures.push({width,height,pagination:false})
    }
  }
  await older.click()
  await page.getByRole('link',{name:'Newest notifications'}).waitFor()
  assert.equal(await list.getByRole('button').count(),6)
  assert.deepEqual(failures,[])
})

test('exports, files and provider entry recheck the current actor and workspace',async t=>{
  const member=await signedIn(t,email)
  const admin=await signedIn(t)
  const report='/reports/c7900000-0000-4000-8000-000000000051/export'
  const asset='/assets/c7900000-0000-4000-8000-000000000051/download'
  const small='/w/'+workspace
  const large='/w/'+largeWorkspace
  for (const path of [
    small+report, small+asset, small+'/operations/time/export',
    '/api/auth/google/start?workspace='+workspace+'&source=ga4',
    '/api/auth/meta/login?workspace='+workspace,
  ]) {
    assert.equal((await member.request.get(path,{maxRedirects:0})).status(),404,path)
  }
  // Reports is enabled here, but the member role lacks the export entitlement.
  assert.equal((await member.request.get(large+report)).status(),403)
  assert.equal((await admin.request.get(small+report)).status(),404)
  assert.equal((await admin.request.get(small+asset)).status(),404)
  assert.equal((await admin.request.get(large+'/operations/time/export')).status(),422)
  const csv=await admin.request.get(large+report)
  assert.equal(csv.status(),200)
  assert.match(csv.headers()['cache-control'],/no-store/)
  const body=await csv.text()
  assert.match(body,/Report 051/)
})

test('timer and manual entry can select task 151 without resetting log units',async t=>{
  const page=await signedIn(t)
  await page.goto('/w/'+largeWorkspace+'/operations/time?display=hours')
  const pager=page.getByRole('navigation',{name:'Task choices'})
  await pager.getByRole('link',{name:'Next'}).click()
  await page.waitForURL(url=>url.searchParams.get('taskPage')==='2')
  assert.equal(new URL(page.url()).searchParams.get('display'),'hours')
  const choose=async area=>{
    await area.getByRole('combobox',{name:'Task',exact:true}).click()
    await page.getByRole('option',{name:/Timer task 151/}).click()
    await area.getByText(/Project · Launch project/).first().waitFor()
  }
  const timers=page.getByRole('region',{name:'Task timers'})
  await choose(timers)
  await page.getByRole('button',{name:'Add manual entry'}).click()
  await choose(page.getByRole('dialog'))
  await page.keyboard.press('Escape')
  await page.getByRole('alertdialog').getByRole('button',{name:'Leave without saving',exact:true}).click()
  await pager.getByRole('link',{name:'Previous'}).click()
  await page.waitForURL(url=>url.searchParams.get('taskPage')==='1')
  assert.equal(await page.getByText('Timer task 151',{exact:true}).count(),0)
})

test('large selectors preserve input and the selected project while paging and searching',async t=>{
  const page=await signedIn(t)
  await page.setViewportSize({width:390,height:844})
  await page.goto('/w/'+largeWorkspace+'/operations/campaigns')
  await page.getByRole('button',{name:'Add campaign',exact:true}).first().click()
  const dialog=page.getByRole('dialog')
  const name=dialog.getByLabel('Campaign name')
  await name.fill('Draft for launch')
  await dialog.getByRole('button',{name:'Next projects'}).click()
  await dialog.getByText('Project choices · Page 2').waitFor()
  const picker=dialog.getByRole('combobox',{name:'Project',exact:true})
  await picker.click()
  await page.getByRole('option',{name:'Project 101',exact:true}).click()
  await dialog.getByRole('button',{name:'Previous projects'}).click()
  await dialog.getByText('Project choices · Page 1').waitFor()
  await dialog.getByRole('searchbox',{name:'Find projects'}).fill('no match')
  await dialog.getByRole('searchbox',{name:'Find projects'}).press('Enter')
  await dialog.getByText(/No matches/).waitFor()
  assert.match(await picker.innerText(),/Project 101/)
  assert.equal(await name.inputValue(),'Draft for launch')
  assert.equal(await dialog.locator('form').evaluate(f=>new FormData(f).get('project_id')),'c7400000-0000-4000-8000-000000000101')
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390)
  if(output) await page.screenshot({path:output+'/directory-project.png'})
})

test('source search selects the last row and its URL restores the selected name',async t=>{
  const page=await signedIn(t,email)
  await page.goto('/w/'+largeWorkspace+'/listening/signals')
  await page.getByRole('searchbox',{name:'Find sources'}).fill('101')
  await page.getByRole('button',{name:'Find',exact:true}).click()
  const picker=page.getByRole('combobox',{name:'Source',exact:true})
  await picker.click()
  await page.getByRole('option',{name:'Source 101',exact:true}).click()
  await picker.evaluate(button=>button.closest('form').requestSubmit())
  await page.waitForURL(url=>url.searchParams.get('source')==='c7800000-0000-4000-8000-000000000101')
  await page.reload()
  await picker.filter({hasText:'Source 101'}).waitFor()
  if(output) await page.screenshot({path:output+'/directory-source.png'})
})

test('file history, stale file pages and workspace menu reach row 101',async t=>{
  const page=await signedIn(t)
  const path='/w/'+largeWorkspace+'/assets'
  await page.goto(path+'?size=100&page=3')
  await page.getByText('File 001.pdf',{exact:true}).waitFor()
  const pager=page.getByRole('navigation',{name:'Files pages'})
  await pager.getByRole('link',{name:'Next'}).click()
  await page.getByText('File 101.pdf',{exact:true}).waitFor()
  assert.equal(await page.getByText('File 001.pdf',{exact:true}).count(),0)
  await page.getByRole('button',{name:/Switch workspace/}).click()
  await page.getByText('Next workspaces',{exact:true}).click()
  await page.getByText('Team 101',{exact:true}).waitFor()
  if(output) await page.screenshot({path:output+'/directory-workspace.png'})
  await page.getByText('Previous workspaces',{exact:true}).click()
  await page.getByText('Team 001',{exact:true}).waitFor()
})

test('workspace switcher dismisses on page scroll but keeps its own list open',async t=>{
  const page=await signedIn(t)
  await page.setViewportSize({width:1280,height:580})
  const trigger=page.getByRole('button',{name:/Switch workspace/})
  const menu=page.locator('.workspace-menu')
  await trigger.click()
  await menu.waitFor()
  await page.mouse.move(950,450)
  await page.mouse.wheel(0,400)
  await page.waitForFunction(()=>window.scrollY>0 || document.querySelector('#workspace-main').scrollTop>0)
  await menu.waitFor({state:'hidden',timeout:1800})
  await page.goto('/w/'+largeWorkspace+'/assets')
  await trigger.press('Enter')
  const list=menu.locator('.workspace-menu-list')
  await list.hover()
  await page.mouse.wheel(0,260)
  await page.waitForFunction(()=>document.querySelector('.workspace-menu-list')?.scrollTop>0)
  assert.equal(await menu.isVisible(),true)
  await page.keyboard.press('Escape')
  await page.locator('.workspace-switch:focus').waitFor()
})

test('workspace deletion keeps typed confirmation and supports keyboard cancellation',async t=>{
  const page=await signedIn(t)
  await page.goto('/w/'+workspace+'/settings/delete')
  const button=page.getByRole('button',{name:'Delete workspace',exact:true})
  assert.equal(await button.isDisabled(),true)
  const name=page.getByLabel('Workspace name')
  let submissions=0
  page.on('request',request=>{
    if (request.method()==='POST' && request.url().endsWith('/settings/delete')) submissions++
  })
  await name.fill('Search fixture workspace')
  await name.press('Enter')
  assert.equal(await page.locator('form [role=alert]').count(),0)
  await button.click()
  const dialog=page.getByRole('alertdialog')
  await dialog.waitFor({timeout:2000})
  await dialog.getByRole('button',{name:'Cancel'}).waitFor()
  await page.waitForFunction(()=>document.activeElement?.textContent==='Cancel')
  await dialog.getByRole('button',{name:'Cancel'}).click()
  await dialog.waitFor({state:'hidden'})
  assert.equal(await name.inputValue(),'Search fixture workspace')
  await button.press('Enter')
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'hidden'})
  assert.equal(submissions,0)
  assert.ok(page.url().endsWith('/settings/delete'))
  await button.click()
  await dialog.getByRole('button',{name:'Delete workspace',exact:true}).click()
  // A simulated rename after the page loaded must reject the stale name.
  await page.getByText('Enter the workspace name exactly as shown.').waitFor()
  assert.equal(submissions,1)
})

test('creator admin sees the appropriate deletion path only on eligible workspaces',async t=>{
  const page=await signedIn(t,'admin@roles.test')
  const trigger=page.getByRole('button',{name:/Switch workspace/})
  const menu=page.locator('.workspace-menu')
  await trigger.click()
  await menu.waitFor()
  assert.equal(await menu.getByText('Delete workspace').count(),0)
  await menu.getByText('Demo workspace',{exact:true}).waitFor()
  await page.goto('/w/'+workspace+'/settings/delete')
  assert.equal(await page.getByLabel('Workspace name').count(),0)
  await page.goto('/w/'+groupWorkspace)
  await trigger.click()
  await menu.getByText('Delete workspace').click()
  await page.getByLabel('Workspace name').waitFor()
  await page.goto('/w/'+largeWorkspace)
  await trigger.click()
  await menu.getByText('Delete demo workspace').waitFor()
  await menu.getByText('Delete demo workspace').click()
  await page.waitForURL('/settings/demo#delete-demo')
  await page.getByRole('button',{name:'Delete demo workspace'}).click()
  await page.getByRole('alertdialog').getByRole('button',{name:'Cancel'}).click()
  await page.getByRole('link',{name:'Open demo workspace'}).waitFor()
})

test('workspace switcher fits mobile and account deletion can be cancelled',async t=>{
  const page=await signedIn(t,'admin@roles.test')
  await page.setViewportSize({width:390,height:700})
  await page.emulateMedia({colorScheme:'dark'})
  await page.goto('/w/'+groupWorkspace)
  await page.getByRole('button',{name:'Open workspace navigation'}).click()
  await page.getByRole('button',{name:/Switch workspace/}).click()
  const menu=page.locator('.workspace-menu')
  await menu.getByText('Delete workspace').waitFor()
  const bounds=await menu.boundingBox()
  assert.ok(bounds.x>=0 && bounds.x+bounds.width<=390 && bounds.y+bounds.height<=700)
  if(output) await page.screenshot({path:output+'/switch-mobile.png'})
  await page.keyboard.press('Escape')
  await menu.waitFor({state:'hidden'})
  await page.goto('/settings/account/delete')
  await page.getByLabel('Confirm email address').fill('admin@roles.test')
  await page.getByRole('button',{name:'Delete my account'}).click()
  const dialog=page.getByRole('alertdialog')
  await dialog.waitFor()
  if(output) await page.screenshot({path:output+'/account-confirm.png'})
  await dialog.getByRole('button',{name:'Cancel'}).click()
  await dialog.waitFor({state:'hidden'})
  assert.equal(await page.getByLabel('Confirm email address').inputValue(),'admin@roles.test')
})

test('removing an assignment submits the named action only after confirmation',async t=>{
  const page=await signedIn(t,demoPerson(1),demoWorkspace)
  await page.goto('/w/'+demoWorkspace+'/operations/accounts?tab=people&account='+demoId('client',1,1))
  const form=page.getByRole('form',{name:'Assignment of Mona Nassar'})
  const trigger=form.getByRole('button',{name:'Remove Mona Nassar'})
  await trigger.waitFor()
  await form.evaluate(element=>{
    element.addEventListener('submit',event=>{
      event.preventDefault()
      const data=new FormData(element,event.submitter)
      element.dataset.submissions=(element.dataset.submissions??'')+data.get('assigned')
    })
  })
  const dialog=page.getByRole('alertdialog',{name:'Remove from client'})
  await trigger.click()
  assert.match(await dialog.innerText(),/Mona Nassar.*Harbour Residences/)
  await dialog.getByRole('button',{name:'Cancel'}).click()
  await dialog.waitFor({state:'hidden'})
  assert.equal(await form.getAttribute('data-submissions'),null)
  await trigger.click()
  await dialog.getByRole('button',{name:'Remove from client'}).click()
  await dialog.waitFor({state:'hidden'})
  assert.equal(await form.getAttribute('data-submissions'),'no')
})

test('member permission groups preserve the primary role and require a current preview',async t=>{
  const page=await signedIn(t)
  const access=wid=>'/w/'+wid+'/settings/team?access='+groupMember
  // The record names the role under every tab.
  const role=page.getByText('Workspace role',{exact:true}).locator('..').getByText('Project reviewer',{exact:true})
  await page.goto(access(groupWorkspace))
  await role.waitFor()
  const form=page.getByRole('form',{name:'Member permission groups'})
  const campaigns=form.getByRole('checkbox',{name:'Campaign reviewers'})
  const reports=form.getByRole('checkbox',{name:'Report readers'})
  const preview=form.getByRole('button',{name:'Preview permissions'})
  const save=form.getByRole('button',{name:'Save group assignments'})
  await campaigns.check()
  await preview.click()
  await save.waitFor()
  await reports.check()
  await save.waitFor({state:'hidden'})
  await preview.click()
  const effective=form.getByRole('list',{name:'Effective permissions'})
  await effective.getByText('Campaigns',{exact:true}).waitFor()
  await effective.getByText('Listening reports',{exact:true}).waitFor()
  await save.click()
  await save.waitFor({state:'hidden'})
  await page.reload()
  await campaigns.waitFor()
  assert.ok(await campaigns.isChecked() && await reports.isChecked())
  await role.waitFor()
  await page.goto(access(workspace))
  await role.waitFor()
  assert.equal(await form.count(),0)
  const setup=page.getByRole('link',{name:'Set up permission groups'})
  assert.equal(await setup.getAttribute('href'),'/w/'+workspace+'/settings/roles#permission-groups')
  await setup.click()
  await page.locator('#permission-groups').getByRole('button',{name:'Create group'}).waitFor()
})

test('an agent whose access ended gets the consent page again, and one with a workspace goes straight on',async t=>{
  const page=await signedIn(t,email), [connected,ended]=agents, consent=agent=>'/oauth/consent?authorization_id='+agent
  const remembered=async()=>(await fetch('http://127.0.0.1:'+(process.env.PORTAL_FIXTURE_PORT ?? 54328)+'/fixture-agent')).json()
  t.after(()=>breakRead())
  // Without the list nobody knows whether this agent still has access. It is not sent on, and no consent ends.
  await breakRead('connected_agents')
  await page.goto(consent(ended))
  await page.getByRole('heading',{name:'Connection unavailable'}).waitFor()
  assert.deepEqual(await remembered(),agents)
  await breakRead()
  await page.goto(consent(ended))
  await page.getByRole('heading',{name:'Connect Fixture agent'}).waitFor()
  await page.getByRole('button',{name:'Allow access'}).waitFor()
  assert.deepEqual(await remembered(),[connected])
  await page.goto(consent(connected),{waitUntil:'commit'})
  await page.waitForURL(/\/fixture-agent\?code=/)

  // Revoke in Integrations ends the consent as well.
  const admin=await signedIn(t)
  await admin.goto('/w/'+workspace+'/settings/integrations?setup=mcp')
  await admin.getByRole('dialog').getByRole('button',{name:'Revoke',exact:true}).click()
  await admin.getByRole('alertdialog').getByRole('button',{name:'Revoke',exact:true}).click()
  await admin.getByText('No authorized agents for your account.').waitFor()
  assert.deepEqual(await remembered(),[])

  // A Super Admin opens 101 workspaces here, but an agent works only for a member. So the list names the one they belong to.
  await admin.goto(consent(connected))
  await admin.getByRole('combobox',{name:'Workspace',exact:true}).click()
  await admin.getByRole('option').first().waitFor()
  assert.deepEqual(await admin.getByRole('option').allInnerTexts(),['Search fixture workspace'])
})
