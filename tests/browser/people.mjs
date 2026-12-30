// Names, statuses and removed accounts against the database of the test site.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { demoApi, demoId, demoPage as signIn, demoPerson, demoWorker, fits } from './supabase-fixture.mjs'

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

test('an invitation from the team page needs the full name and shows it, and a new link lasts as long as the first',async t=>{
  const page=await signIn(t,4,{company:2}), name='Invited person '+randomUUID().slice(0,8), email=randomUUID().slice(0,8)+'@invited.test'
  await page.goto(base+'/team')
  await page.getByLabel('Workspace content').getByText('Invite teammate').click()
  const form=page.locator('form').filter({has:page.getByLabel('Invitee email')})
  // Only managers the database accepts: those of Digital for somebody in Digital, and for nobody else.
  const digitalManagers=async()=>{
    await form.getByRole('button',{name:'Show reporting managers'}).click()
    await page.getByRole('option',{name:'No manager',exact:true}).waitFor()
    const names=await page.getByRole('option').allTextContents()
    await page.keyboard.press('Escape')
    await page.getByRole('option').first().waitFor({state:'detached'})
    return names.filter(text=>/· Digital/.test(text)).length
  }
  const department=async option=>{
    await form.getByRole('combobox',{name:'Department'}).click()
    await page.getByRole('option',{name:option}).click()
  }
  assert.equal(await digitalManagers(),0,'no department chosen yet')
  await department(/^Creative/)
  assert.equal(await digitalManagers(),0,'another department')
  await department(/^Digital/)
  assert.ok(await digitalManagers()>0,'the same department')
  await form.getByLabel('Invitee email').fill(email)
  await form.getByRole('button',{name:'Create invitation'}).click()
  assert.ok(await form.getByLabel('Full name').evaluate(input=>!input.validity.valid),'the name is required')
  await form.getByLabel('Full name').fill(name)
  await form.getByRole('button',{name:'Create invitation'}).click()
  await form.getByLabel('Private setup link').waitFor()
  assert.deepEqual((await platform.rpc('staff_invitation_lifecycle',{wid})).filter(invite=>invite.email===email).map(invite=>invite.display_name),[name])
  // "New link" replaces that one and lasts as long.
  const mine=page.getByRole('region',{name:'Recent invitations'}).getByRole('listitem').filter({hasText:email})
  await mine.getByRole('button',{name:'New link for '+email}).click()
  await mine.getByText('Share it privately. It works once, for 48 hours.',{exact:true}).waitFor()
  const [{expires_at}]=(await platform.rpc('staff_invitation_lifecycle',{wid})).filter(invite=>invite.email===email)
  assert.ok(Date.parse(expires_at)-Date.now()>47*3600000,'the new link lasts 48 hours')
  // Too soon for an email, so nothing changed and the link on screen still works.
  await mine.getByRole('button',{name:'Resend setup email to '+email}).click()
  await mine.getByText('Wait a few minutes before sending another setup link.',{exact:true}).waitFor()
  await mine.getByText('Share it privately. It works once, for 48 hours.',{exact:true}).waitFor()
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
  assert.equal(await page.getByText(/^A running timer of this person stops/).count(),0,'nothing changed yet')
  await change('Viewer')
  const timer='A running timer of this person stops, and clients they manage need a new account manager.'
  const crm=' If they have a CRM role, it stays and they can still work in the CRM. Change it under “CRM role and teams” on their Access page.'
  await page.getByText(timer+' Their open tasks become unassigned.'+crm,{exact:true}).waitFor()
  await page.getByText(/^A Viewer reads only the tasks of their department/).waitFor()
  await change('Managing director')
  await page.getByText(timer+crm,{exact:true}).waitFor()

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

test('a new name in Profile reaches the menu and the colleagues in every workspace',async t=>{
  const page=await signIn(t,8), name='Nour '+randomUUID().slice(0,8), me=demoId('person',1,8)
  await page.goto('/w/'+demoId('ws',1)+'/profile')
  assert.equal(await page.getByLabel('Job title').count(),0,'the job title is not a field here')
  await page.getByLabel('Display name').fill(name)
  await page.getByRole('button',{name:'Save profile'}).click()
  await page.getByText('Saved.',{exact:true}).waitFor()
  await page.getByRole('button',{name:/Account menu/}).getByText(name).waitFor()
  await page.getByRole('heading',{level:2,name}).waitFor()
  for (const company of [1,4])
    assert.equal((await (await demoApi(1,company)).rpc('workspace_people',{})).find(row=>row.member_id===me).display_name,name)
  await page.goto('/w/'+demoId('ws',4)+'/profile')
  await page.getByRole('heading',{level:2,name}).waitFor()
  await (await demoApi(8)).rpc('save_own_name',{label:'Nour Nassar'})
})

test('a Super Admin revokes the right of another one who is the only Owner of a workspace',async t=>{
  const mail=demoPerson(8,2), workspace_name='Only owner '+randomUUID().slice(0,8)
  await platform.rpc('update_staff_access',{wid,member:person(8),requested_role:'super_admin',department:null})
  // Whoever creates a workspace is its only Owner. This function takes no workspace.
  const made=await (await demoApi(8,2)).rpc('create_workspace',{wid:undefined,workspace_name})
  const page=await signIn(t,'platform'), accounts=page.getByRole('region',{name:'Active Super Admin accounts',exact:true})
  await page.goto('/platform/users')
  const other=accounts.getByRole('listitem').filter({hasText:mail})
  await other.getByRole('button',{name:/^More actions for /}).click()
  const menu=page.getByRole('dialog',{name:/^Actions for /}), revoke=menu.getByRole('button',{name:/^Revoke Super Admin for /})
  await revoke.waitFor()
  assert.equal(await menu.getByRole('button',{name:/^Permanently delete account for /}).count(),0,'the only Owner cannot be deleted')
  assert.equal(await accounts.getByRole('button',{name:'More actions for Demo Platform'}).count(),0,'nobody revokes the own right')
  await revoke.click()
  const ask=page.getByRole('alertdialog')
  await ask.getByText(/Where they are an Owner, they stay an Owner/).waitFor()
  await ask.getByRole('textbox').fill(mail)
  await ask.getByRole('button',{name:'Revoke Super Admin'}).click()
  await page.getByText('Super Admin access revoked. The account was kept.',{exact:true}).waitFor()
  assert.equal(await other.count(),0)
  // Still the Owner there, so they can delete it, and a Member in the other workspace.
  const after=await demoApi(8,2)
  assert.deepEqual((await after.rows('workspace_members?select=role&workspace_id=eq.'+wid+'&user_id=eq.'+person(8))).map(row=>row.role),['member'])
  await after.rpc('delete_workspace',{wid:made,confirmation:workspace_name})
})

test('the forms say what Digital opens and when "Reports to" ends',async t=>{
  const page=await signIn(t,1,{company:2}), digital=/^Digital also opens Market Intelligence/, reporting=/“Reports to” ends where it no longer fits/
  await page.goto(base+'/settings/team/departments')
  await page.getByText(/so it cannot be deleted/).waitFor()
  await page.getByRole('button',{name:'Delete department Creative'}).waitFor()
  assert.equal(await page.getByRole('button',{name:'Delete department Digital'}).count(),0)
  await page.goto(base+'/settings/team?access='+person(7))
  await page.getByText(digital).waitFor()
  assert.equal(await page.getByText(reporting).count(),0,'nothing changed yet')
  await page.getByRole('combobox',{name:'Department'}).click()
  await page.getByRole('option',{name:/^Creative/}).click()
  await page.getByText(reporting).waitFor()
  assert.equal(await page.getByText(/^Exceptions that were set for this person/).count(),0,'the role is still the same')
  await page.getByRole('combobox',{name:'Workspace role'}).click()
  await page.getByRole('option',{name:'Member',exact:true}).click()
  await page.getByText(/^Exceptions that were set for this person/).waitFor()
  await page.getByText(digital).waitFor({state:'detached'})
  const md=await signIn(t,4,{company:2})
  await md.goto(base+'/team?q='+demoPerson(7,2))
  await md.getByRole('button',{name:/^More actions for /}).click()
  await md.getByRole('button',{name:/^Edit access for /}).click()
  await md.getByText(digital).waitFor()
  await md.getByText(reporting).waitFor()
})

test('a custom role says whose work it opens, in the role and where somebody gets it',async t=>{
  const owner=await demoApi(1,2), page=await signIn(t,1,{company:2}), name='Studio '+randomUUID().slice(0,8)
  const pick=async(field,option)=>{ await page.getByRole('combobox',{name:field,exact:true}).click(); await page.getByRole('option',{name:option}).click() }
  await page.goto(base+'/settings/roles?role=new')
  await pick('Works like',/^Member$/)
  await page.getByText('Does their own work and manages nobody.',{exact:true}).waitFor()
  await pick('Works like',/^Manager$/)
  await page.getByText(/^Sees, gives and approves the tasks of team leads/).waitFor()
  await page.getByLabel('Role name',{exact:true}).fill(name)
  await page.getByRole('button',{name:'Create role',exact:true}).click()
  await page.waitForURL(url=>url.searchParams.get('notice')==='saved')
  const [role]=(await owner.rpc('workspace_custom_roles',{})).filter(item=>item.name===name)
  t.after(()=>owner.rpc('delete_workspace_custom_role',{custom_role:role.role_id}))
  assert.equal(role.access_level,'full')
  await page.getByRole('listitem').filter({hasText:name}).getByText('Works like: Manager · 0 members').waitFor()
  await page.goto(base+'/settings/team?access='+person(7))
  await pick('Workspace role',new RegExp('^'+name))
  await page.getByText(/Works like: Manager\. Sees, gives and approves/).waitFor()
  assert.equal(await page.getByText(/^Exceptions that were set for this person/).count(),0,'a custom role clears them')
})

test('the page of one person says what the role takes away from them',async t=>{
  const owner=await demoApi(1,2), page=await signIn(t,1,{company:2}), section=page.getByRole('region',{name:'Campaigns',exact:true})
  const read=role=>owner.rpc('read_workspace_builtin_permissions',{builtin_role:role})
  const limit=async(role,sections)=>owner.rpc('save_workspace_builtin_section_access',{builtin_role:role,sections,restrict_writes:false,levels:{},expected:await read(role)})
  const allow=overrides=>owner.rpc('save_staff_section_access',{member:person(7),overrides,levels:{}})
  t.after(async()=>{ await limit('lead',{}); await limit('admin',{}); await allow({}) })
  await allow({campaigns:true})
  await limit('lead',{campaigns:false})
  await limit('admin',{campaigns:false})

  await page.goto(base+'/settings/team?access='+person(7))
  await page.getByText(/A group replaces the level from the role for its sections, so it can also lower it/).waitFor()
  await section.getByText('The role or a permission group blocks this section.',{exact:true}).waitFor()
  await section.getByText('Blocked',{exact:true}).waitFor()
  assert.equal(await section.getByRole('combobox',{name:'Campaigns access level'}).count(),0,'no level for a blocked section')

  // An Admin always reads a section, so a block leaves them viewing it.
  await page.goto(base+'/settings/team?access='+person(3))
  await section.getByText('The role or a permission group limits this section to View.',{exact:true}).waitFor()
  await section.getByRole('combobox',{name:'Campaigns visibility'}).click()
  await page.getByRole('option',{name:'Limit to viewing',exact:true}).click()
  await section.getByText('View',{exact:true}).waitFor()
  assert.equal(await section.getByText('Blocked',{exact:true}).count(),0)

  await limit('lead',{})
  await page.goto(base+'/settings/team?access='+person(7))
  await section.getByRole('combobox',{name:'Campaigns access level'}).waitFor()
  assert.equal(await section.getByText(/^The role or a permission group/).count(),0)
})

test('an Owner continues a social account whose person no longer manages accounts',async t=>{
  // Person 2 connected it with the saved sign-in of the workspace, and is a Member afterwards.
  const owner=await demoApi(1,2), {revision}=(await demoWorker('set_meta_graph_token',{wid,actor_id:person(2),long_lived_token:'invented-token',expires_at:null}),
    await demoWorker('get_meta_graph_token',{wid,actor_id:person(2)}))[0]
  const id=await demoWorker('social_connect',{wid,actor_id:person(2),network:'facebook',external_key:'990000000000077',label:'Left behind',revision_id:revision,page_token:'invented-token'})
  t.after(async()=>{ await owner.rpc('disconnect_meta_portfolio',{}); await owner.rpc('update_staff_access',{member:person(2),requested_role:'admin',department:null}) })
  await owner.rpc('update_staff_access',{member:person(2),requested_role:'member',department:null})
  await demoWorker('claim_social_jobs',{})
  const page=await signIn(t,1,{company:2})
  await page.goto(base+'/portfolio?account='+id)
  await page.getByText('Refresh stopped · the person it ran for no longer manages accounts').first().waitFor()
  assert.equal(await page.getByRole('button',{name:'Pause',exact:true}).count(),0)
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await page.getByText('Queued for the next scheduled run').first().waitFor()
})

test('a Super Admin declines a request for an account',async t=>{
  const page=await signIn(t,'platform'), mail='pending@portal.example.test'
  const approvals=page.getByRole('region',{name:'Account approvals',exact:true}), request=approvals.getByRole('listitem').filter({hasText:mail})
  await page.goto('/platform')
  await request.getByRole('button',{name:'Decline '+mail}).click()
  const ask=page.getByRole('alertdialog')
  await ask.getByText(/They can register again\.$/).waitFor()
  await ask.getByRole('button',{name:'Decline'}).click()
  await request.waitFor({state:'detached'})
  await page.reload()
  await approvals.waitFor()
  assert.equal(await request.count(),0)
})

test('an Admin without Full access to Market Intelligence reads why the AI provider cannot be changed',async t=>{
  const owner=await demoApi(1,2), set=levels=>owner.rpc('save_staff_section_access',{member:person(3),overrides:{},levels})
  t.after(()=>set({}))
  await set({listening:'view'})
  const page=await signIn(t,3,{company:2}), sheet=page.getByRole('dialog',{name:'AI setup'})
  await page.goto(base+'/settings/integrations?setup=ai')
  await sheet.getByText(/^Changing the provider needs Full access to Market Intelligence/).waitFor()
  assert.ok(await sheet.getByRole('button',{name:'Set provider'}).isDisabled())
})

test('a Department head manages campaigns and the topics and labels',async t=>{
  const head=await demoApi(5,2), page=await signIn(t,5,{company:2}), name='Head campaign '+randomUUID().slice(0,8), category='Offers '+randomUUID().slice(0,8)
  await head.insert('campaigns',{project_id:demoId('project',2,1),name})
  await page.goto(base+'/operations/campaigns?q='+encodeURIComponent(name))
  await page.getByRole('button',{name:'Add campaign',exact:true}).waitFor()
  await page.getByRole('button',{name:'Edit campaign '+name,exact:true}).waitFor()
  await page.getByRole('button',{name:'Start campaign',exact:true}).click()
  await page.getByText('Campaign started in Marketing Portal.',{exact:true}).waitFor()
  await page.goto(base+'/listening/competitors')
  await page.getByRole('button',{name:'Topics and labels',exact:true}).click()
  await page.getByRole('dialog',{name:'Topics and labels'}).getByRole('button',{name:'Add category',exact:true}).click()
  const form=page.getByRole('dialog',{name:'Add category'})
  await form.getByLabel('Category name').fill(category)
  await form.getByLabel('When to use this category').fill('Discounts')
  await form.getByRole('button',{name:'Add category',exact:true}).click()
  await page.getByText('Category saved.',{exact:true}).waitFor()
  await head.rpc('change_competitor_category',{operation:'delete',original_name:category,expected_description:'Discounts',category_name:'',category_description:''})
})

test('an Admin adds, renames and deletes a department, and the Managing director has no form for it',async t=>{
  const admin=await signIn(t,2,{company:2}), name='Studio '+randomUUID().slice(0,8), code='Q'+randomUUID().slice(0,6).toUpperCase(), form=admin.getByRole('dialog')
  await admin.goto(base+'/settings/team/departments')
  await admin.getByRole('button',{name:'Add department',exact:true}).click()
  await form.getByLabel('Department name').fill(name)
  await form.getByLabel('Department code').fill(code)
  await form.getByRole('button',{name:'Add department',exact:true}).click()
  await admin.getByText('Department added.',{exact:true}).waitFor()
  await admin.getByRole('button',{name:'Edit department '+name,exact:true}).click()
  await form.getByLabel('Department name').fill(name+' B')
  await form.getByRole('button',{name:'Save changes',exact:true}).click()
  await admin.getByText('Department updated.',{exact:true}).waitFor()
  await admin.getByRole('button',{name:'Delete department '+name+' B',exact:true}).click()
  await admin.getByRole('alertdialog').getByRole('button',{name:'Delete department',exact:true}).click()
  await admin.getByText('Department deleted.',{exact:true}).waitFor()
  const md=await signIn(t,4,{company:2})
  await md.goto(base+'/team')
  await md.getByLabel('Workspace content').getByText('Invite teammate').waitFor()
  assert.equal(await md.getByText('Create department').count(),0)
})
