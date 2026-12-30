import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Settings } from './roles.ts'
import { crmStaffAccess, leadsSeen, teamTree, withBelow } from './staff-access.ts'

const role=(code:string,scope:'none'|'assigned'|'team'|'workspace',permissions:string[]=[],builtin=true)=>({code,name:code,scope,builtin,permissions})
const settings:Settings={
  revision:'v1',
  teams:[
    {id:'e',name:'East',parent:'s'},{id:'ea',name:'East A',parent:'e'},{id:'g',name:'General',parent:null},
    {id:'s',name:'Sales',parent:null},{id:'w',name:'West',parent:'s'},
  ],
  roles:[
    {...role('sales_agent','assigned'),name:'Sales'},{...role('crm_admin','none',['roles']),name:'CRM Admin'},
    {...role('sales_manager','team'),name:'Manager'},
  ],
  members:[
    {id:'admin',name:'Admin',administrator:true,code:'sales_agent',teams:['West']},
    {id:'rep',name:'Agent',code:'sales_agent',teams:['East']},
    {id:'boss',name:'Boss',code:'sales_manager',teams:['East']},
    {id:'none',name:'No access',code:null,teams:[]},
    {id:'editor',name:'Editor',code:'crm_admin',teams:[]},
    {id:'shut',name:'Shut',code:'sales_agent',teams:['East'],closed:true},
  ],
}

test('teams are listed under the team above them',()=>{
  assert.deepEqual(teamTree(settings.teams).map(team=>[team.name,team.depth]),
    [['General',0],['Sales',0],['East',1],['East A',2],['West',1]])
})

test('a team brings every team below it, but not the team beside it',()=>{
  assert.deepEqual(withBelow(settings.teams,['e']).map(team=>team.name),['East','East A'])
  assert.deepEqual(withBelow(settings.teams,['s','ea']).map(team=>team.name),['Sales','East','East A','West'])
  assert.deepEqual(withBelow(settings.teams,[]),[])
})

test('the access text says which leads a role shows',()=>{
  const sees=(one:ReturnType<typeof role>,...teams:string[])=>leadsSeen(one,teams,settings.teams)
  assert.equal(sees(role('sales_manager','team'),'East','General'),'Leads of General, East and East A, and their own')
  assert.equal(sees(role('sales_manager','team')),'Only their own leads until you choose a team')
  assert.equal(sees(role('sales_agent','assigned'),'East'),'Only their own leads')
  assert.equal(sees(role('marketing','none',['reports'])),'Totals only, no lead records')
  assert.equal(sees(role('reviewer','none',[],false)),'No lead records')
  assert.equal(sees(role('auditor','workspace',[],false)),'All leads in this workspace')
  assert.equal(sees(role('crm_admin','none',['roles'])),'Can delete and restore leads, with contact details hidden')
})

test('staff shows operational duties separately from administrative access',()=>{
  const roster=crmStaffAccess(settings,'admin')
  assert.equal(roster.get('admin')?.role,'Sales')
  assert.equal(roster.get('admin')?.sees,'All leads in this workspace')
  assert.equal(roster.get('rep')?.sees,'Only their own leads')
  assert.equal(roster.get('boss')?.sees,'Leads of East and East A, and their own')
  assert.equal(roster.get('none')?.role,'No CRM access')
  assert.equal(roster.get('none')?.sees,'')
  assert.equal(roster.has('absent'),false)
  assert.match(roster.get('shut')?.sees ?? '',/^No leads or totals now/)
})

test('CRM role editors cannot change their own role or administrator duties',()=>{
  const roster=crmStaffAccess(settings,'editor')
  assert.equal(roster.has('rep'),true)
  assert.equal(roster.has('editor'),false)
  assert.equal(roster.has('admin'),false)
})
