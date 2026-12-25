import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Settings } from './roles.ts'
import { crmStaffAccess } from './staff-access.ts'

const settings:Settings={
  revision:'v1',mode:'queue',history:[],
  roles:[
    {code:'sales_agent',name:'Sales',scope:'assigned',builtin:true,permissions:['claim']},
    {code:'reviewer',name:'Reviewer',scope:'assigned',builtin:false,permissions:[]},
    {code:'crm_admin',name:'CRM Admin',scope:'none',builtin:true,permissions:['roles']},
  ],
  members:[
    {id:'admin',name:'Admin',administrator:true,code:'sales_agent',teams:['West']},
    {id:'rep',name:'Agent',code:'sales_agent',teams:['East']},
    {id:'custom',name:'Custom',code:'reviewer',teams:['East']},
    {id:'none',name:'No access',code:null,teams:[]},
    {id:'editor',name:'Editor',code:'crm_admin',teams:[]},
  ],
}

test('staff shows operational duties separately from administrative access',()=>{
  const roster=crmStaffAccess(settings,'admin')
  assert.equal(roster.get('admin')?.role,'Sales')
  assert.equal(roster.get('admin')?.visibility,'All workspace leads')
  assert.equal(roster.get('rep')?.visibility,'Shared queue')
  assert.equal(roster.get('custom')?.visibility,'Assigned only')
  assert.equal(roster.get('none')?.role,'No CRM access')
  assert.equal(roster.get('editor')?.visibility,'Delete and restore workspace leads · Contacts hidden')
  assert.equal(roster.has('absent'),false)
})

test('CRM role editors cannot change their own role or administrator duties',()=>{
  const roster=crmStaffAccess({...settings,mode:'team'},'editor')
  assert.equal(roster.get('rep')?.visibility,'Team visibility')
  assert.equal(roster.get('custom')?.visibility,'Team visibility')
  assert.equal(roster.has('editor'),false)
  assert.equal(roster.has('admin'),false)
})
