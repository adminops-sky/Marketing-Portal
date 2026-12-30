// Names, statuses and removed accounts against the database of the test site.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { demoApi, demoId, demoPage as signIn, demoPerson, fits } from './supabase-fixture.mjs'

const wid=demoId('ws',2), base='/w/'+wid, person=n=>demoId('person',2,n)
const platform=await demoApi('platform')
/** The browser asks the database for the status itself. This server only answers the website, so the test passes the question on. */
const statuses=page=>page.route(/\/rpc\/(presence_beat|choose_presence)$/,async route=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'POST'}
  if (route.request().method()==='OPTIONS') return route.fulfill({status:204,headers})
  const response=await route.fetch()
  return route.fulfill({response,headers:{...response.headers(),...headers}})
})
const row=(page,n)=>page.locator('#recoverable').getByRole('listitem').filter({hasText:demoPerson(n,2)})

test('an invitation from the team page needs the full name and shows it',async t=>{
  const page=await signIn(t,4,{company:2}), name='Invited person '+randomUUID().slice(0,8), email=randomUUID().slice(0,8)+'@invited.test'
  await page.goto(base+'/team')
  await page.getByText('Invite teammate').click()
  const form=page.locator('form').filter({has:page.getByLabel('Invitee email')})
  await form.getByLabel('Invitee email').fill(email)
  await form.getByRole('button',{name:'Create invitation'}).click()
  assert.ok(await form.getByLabel('Full name').evaluate(input=>!input.validity.valid),'the name is required')
  await form.getByLabel('Full name').fill(name)
  await form.getByRole('button',{name:'Create invitation'}).click()
  await form.getByLabel('Private setup link').waitFor()
  assert.deepEqual((await platform.rpc('staff_invitation_lifecycle',{wid})).filter(invite=>invite.email===email).map(invite=>invite.display_name),[name])
})

test('who chooses Offline is offline for the owner too, until they choose Online again',async t=>{
  const own=await signIn(t,6,{company:2}), owner=await signIn(t,1,{company:2})
  for (const page of [own,owner]) await statuses(page)
  await own.goto(base)
  const menu=own.getByRole('group',{name:'Your status'}), seen=status=>owner.locator('#staff-members').getByRole('row').filter({hasText:demoPerson(6,2)}).locator('[data-status="'+status+'"]').waitFor()
  const choose=async(name,now)=>{
    await own.getByRole('button',{name:/Account menu/}).click()
    await menu.getByRole('menuitemradio',{name}).click()
    await menu.getByText('Your status: '+now,{exact:true}).waitFor()
    await own.keyboard.press('Escape')
    await owner.goto(base+'/settings/team?q='+demoPerson(6,2))
  }
  await choose(/^Busy/,'Busy')
  await seen('busy')
  assert.equal(await owner.getByRole('button',{name:/^Presence/}).count(),0,'there is no switch any more')
  await choose(/^Offline/,'Offline')
  await seen('offline')
  await own.reload()
  await own.getByRole('button',{name:/Account menu/}).click()
  await menu.getByText('Your status: Offline',{exact:true}).waitFor()
  await own.keyboard.press('Escape')
  await choose(/^Online/,'Online')
  await seen('active')
})

test('a Super Admin deletes accounts without a workspace, one by one or several at once',async t=>{
  for (const n of [10,11,12]) await platform.rpc('remove_workspace_access',{wid,member:person(n),successor:null})
  // The Admin of that workspace may not, although these accounts are free to delete.
  await assert.rejects((await demoApi(2,2)).rpc('delete_platform_user',{wid:null,member:person(10),confirmation:demoPerson(10,2)}),/42501/)
  const page=await signIn(t,'platform',{width:390})
  // A page that no longer exists shows the first one, not an empty list.
  await page.goto('/platform/users?size=100&recover=9')
  await row(page,10).waitFor()
  await fits(page,'the accounts on a phone')
  await page.setViewportSize({width:1440,height:900})

  await row(page,10).getByRole('button',{name:/^Permanently delete account for /}).click()
  const ask=page.getByRole('alertdialog'), confirm=ask.getByRole('button',{name:'Delete account'})
  assert.ok(await confirm.isDisabled())
  await ask.getByRole('textbox').fill(demoPerson(10,2))
  await confirm.click()
  await page.getByText('Staff account permanently deleted.',{exact:true}).waitFor()
  assert.equal(await row(page,10).count(),0)

  for (const n of [11,12]) await row(page,n).getByRole('checkbox').check()
  await page.getByText('2 accounts selected',{exact:true}).waitFor()
  await page.getByRole('button',{name:'Delete',exact:true}).click()
  for (const n of [11,12]) await ask.getByText(demoPerson(n,2),{exact:true}).waitFor()
  await ask.getByRole('button',{name:'Delete 2 accounts'}).click()
  await page.getByText('2 accounts deleted.').waitFor()
  for (const n of [11,12]) await row(page,n).waitFor({state:'detached'})
  await page.reload()
  await page.getByRole('heading',{name:'Removed and unassigned accounts'}).waitFor()
  for (const n of [10,11,12]) assert.equal(await row(page,n).count(),0)

  // Nobody else gets here, also not past the page.
  const admin=await signIn(t,2,{company:2})
  assert.equal((await admin.goto('/platform/users')).status(),404)
})

test('the platform form says what a Viewer loses, and hours of somebody who left say "Former member" to the Managing director too',async t=>{
  const page=await signIn(t,'platform'), role=page.getByRole('combobox',{name:'Workspace role'})
  const change=async name=>{ await role.click(); await page.getByRole('option',{name,exact:true}).click() }
  await page.goto('/platform/users?workspace='+wid+'&edit='+person(9))
  await role.waitFor()
  assert.equal(await page.getByText('A running timer of this person stops.').count(),0,'nothing changed yet')
  await change('Viewer')
  await page.getByText('A running timer of this person stops. Their open tasks become unassigned.',{exact:true}).waitFor()
  await page.getByText(/^A Viewer reads only the tasks of their department/).waitFor()
  await change('Managing director')
  await page.getByText('A running timer of this person stops.',{exact:true}).waitFor()

  const [{task_id}]=await (await demoApi(4,2)).rows('time_entries?select=task_id&state=eq.stopped&task_id=not.is.null&limit=1&user_id=eq.'+person(9))
  const md=await signIn(t,4,{company:2}), hours=md.getByRole('region',{name:'Time entries',exact:true})
  await md.goto(base+'/operations/tasks?task='+task_id)
  await hours.getByRole('table').waitFor()
  assert.equal(await hours.getByText(/^(Former|Workspace) member$/).count(),0,'everybody has a name')
  await platform.rpc('remove_workspace_access',{wid,member:person(9),successor:null})
  await md.reload()
  await hours.getByText('Former member',{exact:true}).first().waitFor()
  assert.equal(await hours.getByText('Workspace member',{exact:true}).count(),0)
})

test('an Owner makes a second one, who then changes the role of the first',async t=>{
  const [first,second]=await Promise.all([signIn(t,1,{company:2}),signIn(t,2,{company:2})]), access=n=>base+'/settings/team?access='+person(n)
  const save=async (page,role)=>{
    await page.getByRole('combobox',{name:'Workspace role'}).click()
    await page.getByRole('option',{name:role,exact:true}).click()
  }
  // An Admin gets no such choice, and cannot open the role of the Owner.
  await second.goto(access(5))
  await second.getByRole('combobox',{name:'Workspace role'}).click()
  await second.getByRole('option',{name:'Member',exact:true}).waitFor()
  assert.equal(await second.getByRole('option',{name:'Owner',exact:true}).count(),0)
  await first.goto(access(2))
  await save(first,'Owner')
  await first.getByText('An Owner can do everything in this workspace, also change the role of other Owners or remove them.',{exact:true}).waitFor()
  await first.getByText(/^They lose the CRM/).waitFor({state:'detached'})
  assert.equal(await first.getByRole('combobox',{name:'Department'}).count(),0)
  await first.getByRole('button',{name:'Save role'}).click()
  await first.getByText('Role saved.',{exact:true}).waitFor()

  await second.goto(access(1))
  await second.getByRole('combobox',{name:'Workspace role'}).click()
  await second.getByRole('option',{name:'Admin',exact:true}).waitFor()
  assert.deepEqual((await second.getByRole('option').allTextContents()).filter(name=>/Super Admin|custom/i.test(name)),[],'only roles that an Owner can change to')
  await second.keyboard.press('Escape')
  await save(second,'Admin')
  await second.getByText(/^They lose the CRM/).waitFor({state:'detached'})
  await second.getByRole('button',{name:'Save role'}).click()
  await second.getByText('Role saved.',{exact:true}).waitFor()
  await first.goto(access(2))
  await first.getByText('The workspace role and sections of this person are protected.',{exact:true}).waitFor()
  // The last Owner stays, also for a Super Admin.
  const page=await signIn(t,'platform')
  await page.goto(access(2))
  await save(page,'Member')
  await page.getByText('They lose the CRM, and their open leads wait for a new owner. To keep it, give them a CRM role after saving.',{exact:true}).waitFor()
  await page.getByRole('button',{name:'Save role'}).click()
  await page.getByText('A workspace needs an Owner. Make somebody else an Owner first.',{exact:true}).waitFor()
  await (await demoApi(2,2)).rpc('update_staff_access',{member:person(1),requested_role:'owner',department:null})
  await (await demoApi(1,2)).rpc('update_staff_access',{member:person(2),requested_role:'admin',department:null})

  // New people get an invitation, and nobody types a password for them.
  await page.goto('/platform/users?workspace='+wid)
  await page.getByRole('link',{name:'Invite user',exact:true}).click()
  await page.getByRole('heading',{level:1,name:'Invite workspace member'}).waitFor()
  await page.getByRole('combobox',{name:'Workspace role'}).waitFor()
  assert.equal(await page.locator('input[type=password]').count(),0)
})
