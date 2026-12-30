import assert from 'node:assert/strict'
import { reportingManagers } from '../modules/workspace/contracts.ts'
import test from 'node:test'
import { invitationDeliveryResult, inviteCreationError } from '../modules/workspace/staff-invitation.ts'

test('provider acceptance, rate limits and transport failures remain separate from invitation state', () => {
  assert.equal(invitationDeliveryResult(null), 'accepted')
  assert.equal(invitationDeliveryResult({ status:429 }), 'rate_limited')
  assert.equal(invitationDeliveryResult({ code:'over_email_send_rate_limit' }), 'rate_limited')
  assert.equal(invitationDeliveryResult({ status:0 }), 'failed')
  assert.equal(invitationDeliveryResult({ status:503 }), 'failed')
})


test('invitation permission and database errors use the same wording for every role',()=>{
  assert.match(inviteCreationError('42501'),/current access/)
  assert.match(inviteCreationError('PGRST202'),/database update/)
  assert.match(inviteCreationError('23505'),/member of this workspace or a Super Admin/)
})

test('"Reports to" offers only the managers that the database accepts',()=>{
  const people: {role:string;department?:string|null}[]=[{role:'super_admin'},{role:'owner'},{role:'admin'},{role:'md'},
    {role:'head',department:'CR'},{role:'lead',department:'DG'},{role:'lead',department:null},{role:'member',department:'DG'}]
  const offered=(role:string,department:string|null,owner:boolean)=>
    reportingManagers(people,role,department,owner).map(person=>[person.role,person.department].filter(Boolean).join(' ')).join(', ')
  assert.equal(offered('member','DG',false),'super_admin, owner, admin, md, lead DG')
  assert.equal(offered('member','',false),'super_admin, owner, admin, md, lead')
  assert.equal(offered('member',null,false),'super_admin, owner, admin, md, lead')
  assert.equal(offered('member','DG',true),'super_admin, owner, admin, md, head CR, lead DG')
  assert.equal(offered('head','DG',true),'super_admin, owner, admin, md')
  assert.equal(offered('admin','',true),'super_admin, owner, admin')
  assert.equal(offered('super_admin','',true),'super_admin')
})
