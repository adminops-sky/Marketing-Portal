import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { connections } from '../modules/crm/social-connections.ts'
import { authenticated, deliveries } from '../modules/crm/social-events.ts'

const wid=crypto.randomUUID(), account='123',token=crypto.randomUUID()
const cfg=connections(JSON.stringify(['whatsapp','ctwa','google','tiktok','fb_form','ig_dm','fb_comment'].map(channel=>({wid,channel,account,token:channel==='tiktok'?'a'+token:token,forms:['22']}))))
const wa=(value:object)=>({object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:account},...value}}]}]})

test('social signatures cover the original bytes and ambiguous bindings fail closed',()=>{
  const signature='sha256='+createHmac('sha256',token).update('abc').digest('hex')
  assert.ok(authenticated('abc',signature,token))
  assert.ok(!authenticated('abcd',signature,token))
  assert.ok(!authenticated('abc','',undefined))
  assert.throws(()=>connections(JSON.stringify([...cfg,{...cfg[0],wid:crypto.randomUUID()}])))
})
test('WhatsApp uses only supported outcomes, never transcripts, never infers a sale from clicks',()=>{
  const msg={from:'12025550141',id:'msg',type:'text',timestamp:'1700000000',text:{body:'private'}}
  const events=deliveries('meta',wa({messages:[msg],statuses:[{id:'sent',status:'sent',timestamp:msg.timestamp,recipient_id:msg.from},{status:'read'}]}),cfg)
  assert.deepEqual(events.map(e=>e.payload.outcome).sort(),['Reply','Sent'])
  assert.equal(JSON.stringify(events).includes('private'),false)
  assert.equal(deliveries('meta',wa({messages:[{...msg,referral:{source_type:'ad',source_id:'123'}}]}),cfg)[0].binding.channel,'ctwa')
  assert.equal(deliveries('meta',wa({messages:[{...msg,type:'reaction'}]}),cfg).length,0)
})
test('Google and TikTok deliveries require the approved secret and form',()=>{
  const lead={lead_id:'11',google_key:token,form_id:22,user_column_data:[{column_id:'PHONE_NUMBER',string_value:'+12025550101'}]}
  assert.equal(deliveries('google',lead,cfg)[0].payload.phone,'+12025550101')
  assert.throws(()=>deliveries('google',{...lead,google_key:'bad'},cfg))
  assert.throws(()=>deliveries('google',{...lead,form_id:55},cfg))
  assert.equal(deliveries('tiktok',{advertiser_id:'123',form_id:'22',lead_id:'tt'},cfg,'Bearer a'+token)[0].payload.ref,'tt')
})
test('approved Page forms are fetched separately, unapproved forms and own comments ignored',()=>{
  const entry={id:account,changes:[{field:'leadgen',value:{leadgen_id:'44',form_id:'22'}},
    {field:'leadgen',value:{leadgen_id:'23',form_id:'33'}},
    {field:'feed',value:{item:'comment',verb:'add',from:{id:account},comment_id:'5'}}]}
  const events=deliveries('meta',{object:'page',entry:[entry]},cfg)
  assert.equal(events.length,1)
  assert.equal(events[0].payload.ref,'44')
})
