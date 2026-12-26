import test from 'node:test'
import assert from 'node:assert/strict'
import { canOpenWorkspaceView, workspaceSections, workspaceView } from '../modules/workspace/navigation.ts'
import { featureSearchResults } from '../modules/search/contracts.ts'
import { crmViews, pagesFor } from '../modules/crm/pages.ts'
import { crmLanding, crmDestination } from '../modules/crm/roles.ts'

test('CRM is absent from direct access and feature search until explicitly granted', () => {
  const view = workspaceView(['crm'])
  assert.equal(view, 'crm')
  const owner = {workspace: 'a', role: 'owner', features: [], googleReports: true} as const
  assert.equal(canOpenWorkspaceView(view, owner.role, owner.features, true), false)
  assert.deepEqual(featureSearchResults('CRM', owner), [])
  assert.equal(canOpenWorkspaceView(view, 'member', [], false, ['crmToday']), true)
  assert.equal(featureSearchResults('CRM', {...owner, crm: ['crmToday']})[0]?.href, '/w/a/crm')
})

test('only explicit CRM roles have a destination', () => {
  for (const value of ['owner', 'admin', 'toString', 'super_admin', null, undefined])
    assert.equal(crmLanding(value), null)
  assert.equal(crmLanding('sales_agent')?.title, 'Today')
  for (const role of ['sales_manager', 'team_leader'])
    assert.equal(crmLanding(role)?.title, 'Team Today')
  assert.equal(crmLanding('crm_admin')?.title, 'CRM settings')
  for (const role of ['marketing', 'management'])
    assert.equal(crmLanding(role)?.title, 'Reports')
})


test('custom roles use their own scope and cannot impersonate administrators', () => {
  const role = {code:'41ce8613-e20d-4200-9059-d3cf568ed284', name:'CRM Admin', builtin:false,
    scope:'none', permissions:['reports'], teams:[]} as const
  assert.equal(crmDestination(role)?.title, 'Reports')
  assert.equal(crmDestination({...role, scope:'team'})?.title, 'Team Today')
  assert.equal(crmDestination({...role, code:'crm_admin'}), null)
  assert.equal(crmDestination({...role, code:'owner'}), null)
  assert.equal(crmDestination(null), null)
})

test('CRM pages have unique links and labels in their own sidebar groups', () => {
  const all = Object.values(crmViews)
  assert.equal(new Set(all.map(v=>v.label)).size,all.length)
  const groups = workspaceSections.filter(group=>group.area==='CRM')
  assert.deepEqual(groups.map(group=>group.label),['Sales','Lead intake','Channels','Workflow','CRM settings'])
  assert.deepEqual(groups.flatMap(group=>group.items).sort(),Object.keys(crmViews).sort())
  assert.ok(workspaceSections.filter(group=>group.area==='Workspace').every(group=>group.items.every(id=>!Object.hasOwn(crmViews,id))))
  assert.deepEqual(workspaceSections[0].items,['overview'])
  for (const [id,view] of Object.entries(crmViews)) {
    assert.equal(workspaceView(view.path.split('/')),id)
    assert.equal(workspaceView([id]),undefined)
  }
})

test('CRM page access follows record scope and permissions even on direct links', () => {
  const agent = {name:'Agent',builtin:true,code:'sales_agent',scope:'assigned',teams:[],permissions:[]} as const
  const crm = pagesFor(agent)
  assert.equal(crm[0],'crmToday')
  for (const view of ['crmTeamToday','crmRoles','crmAccess','crmCustomers','crmReports','crmPipelines','crmAssistant','crmAiSettings','crmSocial','crmWhatsapp','crmReview'] as const)
    assert.equal(canOpenWorkspaceView(view,'member',[],false,crm),false)
  assert.deepEqual(featureSearchResults('CRM roles',{workspace:'a',role:'member',features:[],googleReports:false,crm}),[])
  assert.equal(pagesFor({...agent,scope:'team'})[0],'crmTeamToday')
  assert.deepEqual(pagesFor({...agent,scope:'none',permissions:['reports']}),['crmReports','crmAlerts'])
  assert.deepEqual(pagesFor({...agent,scope:'none',permissions:['fields_manage']}),['crmFields','crmAlerts'])
  assert.ok(pagesFor({...agent,permissions:['ai']}).includes('crmAssistant'))
  assert.ok(!pagesFor({...agent,permissions:['ai']}).includes('crmAiSettings'))
  assert.deepEqual(pagesFor(null),[])
})

test('Deleted leads requires CRM administration or delegated deletion',()=>{
  const viewer={name:'Sales',builtin:true,code:'sales_agent',scope:'assigned',teams:[],permissions:[]} as const
  assert.ok(!pagesFor(viewer).includes('crmDeleted'))
  assert.ok(pagesFor({...viewer,permissions:['delete']}).includes('crmDeleted'))
  const admin=pagesFor({...viewer,code:'crm_admin',scope:'none',permissions:['roles'],recycle:true})
  assert.ok(admin.includes('crmDeleted') && admin.includes('crmLeads'))
  assert.ok(!admin.includes('crmCustomers'))
})

test('a CRM Admin whose sections are limited loses the pages of those sections',()=>{
  const viewer={name:'CRM Admin',builtin:true,code:'crm_admin',scope:'none',teams:[],permissions:['roles','settings']} as const
  const noLeads=pagesFor({...viewer,recycle:false})
  assert.ok(!noLeads.includes('crmLeads') && !noLeads.includes('crmDeleted'))
  for (const page of ['crmTeams','crmAccess','crmRoles','crmHistory','crmPipelines'] as const) assert.ok(noLeads.includes(page),page)
  const leadsOnly=pagesFor({...viewer,permissions:[],recycle:true})
  assert.deepEqual(leadsOnly,['crmLeads','crmDeleted','crmAlerts'])
})
