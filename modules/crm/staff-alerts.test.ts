import test from 'node:test'
import assert from 'node:assert/strict'
import { sendStaffTemplate, staffAccounts } from './staff-alerts-accounts.ts'

const wid='db100000-0000-4000-8000-000000000001'
const actor='db100000-0000-4000-8000-000000000002'
const sender={
  sender:'123456',token:'fixture-token',version:'v25.0',template:'crm_staff',language:'en_US',
  templateApproved:true,deliveryVerified:true,verifiedStaff:{[actor]:'+12025550123'},
}

test('CRM connections require a unique dedicated sender and verified staff mapping',()=>{
  delete process.env.CRM_STAFF_ALERT_ACCOUNTS
  delete process.env.CRM_SOCIAL_CONNECTIONS
  assert.equal(staffAccounts(true,true).size,0)
  function configured(whatsapp:object) {
    process.env.CRM_STAFF_ALERT_ACCOUNTS=JSON.stringify([{wid,email:true,push:true,whatsapp}])
    return staffAccounts(false,true).get(wid)
  }
  assert.deepEqual(configured(sender)?.channels,['push','whatsapp/'+actor])
  assert.deepEqual(configured({...sender,templateApproved:false})?.channels,['push'])
  assert.deepEqual(configured({...sender,deliveryVerified:false})?.channels,['push'])
  assert.deepEqual(configured({...sender,verifiedStaff:{...sender.verifiedStaff,[wid]:'+12025550123'}})?.channels,['push'])
  process.env.CRM_STAFF_ALERT_ACCOUNTS=JSON.stringify([{wid,whatsapp:sender},{wid:actor,whatsapp:sender}])
  assert.equal(staffAccounts(true,true).get(wid)?.sender,undefined)
  for (const channel of ['whatsapp','ctwa']) {
    process.env.CRM_SOCIAL_CONNECTIONS=JSON.stringify([{account:sender.sender,channel}])
    assert.deepEqual(configured(sender)?.channels,['push'])
  }
})

test('staff templates send only the portal link to an approved employee',async t=>{
  const link='https://portal.fixture.test/w/'+wid+'/crm/alerts'
  const mock=t.mock.method(globalThis,'fetch',async (url:string,request:RequestInit)=>{
    assert.equal(url,'https://graph.facebook.com/v25.0/123456/messages')
    assert.equal(request.redirect,'error')
    assert.deepEqual(JSON.parse(String(request.body)),{
      messaging_product:'whatsapp',type:'template',to:'12025550123',
      template:{name:'crm_staff',language:{code:'en_US'},components:[{type:'body',parameters:[{type:'text',text:link}]}]},
    })
    return new Response()
  })
  await sendStaffTemplate(sender,wid,link)
  await sendStaffTemplate({...sender,templateApproved:false},actor,link)
  assert.equal(mock.mock.callCount(),0)
  await sendStaffTemplate(sender,actor,link)
  assert.equal(mock.mock.callCount(),1)
})
