import test from 'node:test'
import assert from 'node:assert/strict'
import { canOpenWorkspaceView, workspaceSections, workspaceView } from '../modules/workspace/navigation.ts'
import { featureSearchResults } from '../modules/search/contracts.ts'
import { canRecycle, crmTabsOf, crmViews, pagesFor } from '../modules/crm/pages.ts'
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

test('whoever has only the CRM has no Overview', () => {
  const opens = (features:Parameters<typeof canOpenWorkspaceView>[2], crm:Parameters<typeof canOpenWorkspaceView>[4]) => canOpenWorkspaceView('overview','member',features,false,crm)
  assert.equal(opens(['crm_leads','crm_reports'],['crmToday']),false)
  assert.deepEqual(featureSearchResults('Overview',{workspace:'a',role:'member',features:['crm_leads'],googleReports:false,crm:['crmToday']}),[])
  assert.equal(opens(['crm_leads','google_reports'],['crmToday']),false,'Google reports need Clients too')
  assert.equal(opens(['crm_leads','tasks'],['crmToday']),true,'one portal section brings it back')
  assert.equal(opens(['crm_leads'],[]),true,'without a CRM role there is no CRM to go to')
})

test('only explicit CRM roles have a destination', () => {
  for (const value of ['owner', 'admin', 'toString', 'super_admin', null, undefined])
    assert.equal(crmLanding(value), null)
  assert.equal(crmLanding('crm_admin')?.title, 'CRM settings')
  for (const role of ['sales_agent', 'telesales', 'team_leader', 'sales_manager', 'marketing', 'management'])
    assert.equal(crmLanding(role)?.title, 'Today')
})


test('custom roles use their own scope and cannot impersonate administrators', () => {
  const role = {code:'41ce8613-e20d-4200-9059-d3cf568ed284', name:'CRM Admin', builtin:false,
    scope:'none', permissions:['reports'], teams:[]} as const
  assert.equal(crmDestination(role)?.title, 'Today')
  assert.equal(crmDestination({...role, permissions:[]})?.title, 'CRM')
  assert.equal(crmDestination({...role, code:'crm_admin'}), null)
  assert.equal(crmDestination({...role, code:'owner'}), null)
  assert.equal(crmDestination(null), null)
})

test('CRM pages have unique links and labels in their own sidebar groups', () => {
  const all = Object.values(crmViews)
  assert.equal(new Set(all.map(v=>v.label)).size,all.length)
  const groups = workspaceSections.filter(group=>group.area==='CRM')
  assert.deepEqual(groups.map(group=>group.label),['Sales','Manage'])
  assert.deepEqual(groups.flatMap(group=>group.items).sort(),Object.keys(crmViews).sort())
  assert.ok(workspaceSections.filter(group=>group.area==='Workspace').every(group=>group.items.every(id=>!Object.hasOwn(crmViews,id))))
  assert.deepEqual(workspaceSections[0].items,['overview'])
  for (const [id,view] of Object.entries(crmViews)) {
    assert.equal(workspaceView(view.path.split('/')),id)
    assert.equal(workspaceView([id]),undefined)
  }
})

test('pages that belong together share one entry, which opens the first one this person may see', () => {
  const entries = (open:readonly string[]) => [...new Set(open.map(page=>crmTabsOf(page,open)?.label ?? page))]
  assert.equal(entries(Object.keys(crmViews)).length,14)
  const settings = {name:'Setup',builtin:true,code:'crm_admin',scope:'none',teams:[],permissions:['roles','settings','fields_manage','ai_budget'],recycle:true} as const
  assert.deepEqual(entries(pagesFor(settings)),['crmLeads','Rules','People and roles'])
  // Duplicate rules are for administrators only.
  assert.deepEqual(crmTabsOf('crmFields',pagesFor(settings)),{label:'Rules',
    pages:['crmRouting','crmFields','crmPipelines','crmCalls','crmFeedback','crmAutomation','crmAiSettings']})
  assert.deepEqual(crmTabsOf('crmFields',pagesFor({...settings,recycle:false,permissions:['fields_manage']})),{label:'Rules',pages:['crmFields']})
  assert.equal(crmTabsOf('crmNeedsReview',Object.keys(crmViews)),undefined)
  // The search still finds each page by its own name.
  const crm = Object.keys(crmViews) as ReturnType<typeof pagesFor>
  for (const [id,{label}] of Object.entries(crmViews))
    assert.equal(featureSearchResults(label,{workspace:'a',role:'owner',features:[],googleReports:false,crm})[0]?.id,id)
})

test('CRM page access follows record scope and permissions even on direct links', () => {
  const agent = {name:'Agent',builtin:true,code:'sales_agent',scope:'assigned',teams:[],permissions:[]} as const
  const crm = pagesFor(agent)
  assert.equal(crm[0],'crmToday')
  for (const view of ['crmRoles','crmAccess','crmCustomers','crmReports','crmPipelines','crmAssistant','crmAiSettings','crmSocial','crmWhatsapp','crmNeedsReview'] as const)
    assert.equal(canOpenWorkspaceView(view,'member',[],false,crm),false)
  assert.deepEqual(featureSearchResults('CRM roles',{workspace:'a',role:'member',features:[],googleReports:false,crm}),[])
  assert.equal(pagesFor({...agent,scope:'team'})[0],'crmToday')
  // The Sales overview is about other people's leads: a team or the workspace, with the report.
  assert.equal(pagesFor({...agent,scope:'team',permissions:['reports']})[0],'crmOverview')
  assert.ok(![pagesFor({...agent,permissions:['reports']}),pagesFor({...agent,scope:'team'})].flat().includes('crmOverview'))
  // Marketing and Management read totals and targets, and no list of leads.
  assert.deepEqual(pagesFor({...agent,scope:'none',permissions:['reports']}),['crmToday','crmTargets','crmReports'])
  assert.deepEqual(pagesFor({...agent,scope:'none',permissions:['fields_manage']}),['crmFields'])
  assert.ok(pagesFor({...agent,permissions:['ai']}).includes('crmAssistant'))
  assert.ok(!pagesFor({...agent,permissions:['ai']}).includes('crmAiSettings'))
  assert.deepEqual(pagesFor(null),[])
})

test('Needs review is for administrators and for managers who may assign and approve',()=>{
  const viewer={name:'Manager',builtin:true,code:'sales_manager',scope:'team',teams:['East'],permissions:['assign','approve']} as const
  assert.ok(pagesFor(viewer).includes('crmNeedsReview'))
  assert.ok(pagesFor({...viewer,scope:'workspace',administrator:true}).includes('crmNeedsReview'))
  assert.ok(!pagesFor({...viewer,permissions:['assign']}).includes('crmNeedsReview'))
  assert.ok(!pagesFor({...viewer,scope:'assigned'}).includes('crmNeedsReview'))
  assert.ok(!pagesFor(viewer).includes('crmImports'))
})

test('Deleted leads requires CRM administration or delegated deletion',()=>{
  const viewer={name:'Sales',builtin:true,code:'sales_agent',scope:'assigned',teams:[],permissions:[]} as const
  assert.ok(!canRecycle(viewer))
  assert.ok(canRecycle({...viewer,permissions:['delete']}))
  const admin=pagesFor({...viewer,code:'crm_admin',scope:'none',permissions:['roles'],recycle:true})
  assert.ok(admin.includes('crmLeads'))
  assert.ok(!admin.includes('crmCustomers'))
})

test('a CRM Admin whose sections are limited loses the pages of those sections',()=>{
  const viewer={name:'CRM Admin',builtin:true,code:'crm_admin',scope:'none',teams:[],permissions:['roles','settings']} as const
  const noLeads=pagesFor({...viewer,recycle:false})
  assert.ok(!noLeads.includes('crmLeads'))
  for (const page of ['crmTeams','crmAccess','crmRoles','crmHistory','crmPipelines'] as const) assert.ok(noLeads.includes(page),page)
  const leadsOnly=pagesFor({...viewer,permissions:[],recycle:true})
  assert.deepEqual(leadsOnly,['crmLeads'])
})
