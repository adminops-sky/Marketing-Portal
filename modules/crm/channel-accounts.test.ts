import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeChannels, verifier } from './channel-accounts.ts'
import { deliveries, eventAccounts, verifies, senderKey } from './social-events.ts'
import { callbackToken, inspectMeta } from './meta-events.ts'

const wid='10000000-0000-4000-8000-000000000001'
const page={provider:'page',wid,account:'1',instagram:'3',forms:['10'],igForms:['11']} as const
const accounts=[{...page,forms:['10'],igForms:['11']},{provider:'page' as const,wid,account:'2',forms:[],igForms:[]},
  {provider:'whatsapp' as const,wid,account:'4',forms:[]}]
test('multiple Pages, Instagram and attached phones resolve signed identifiers without cross-routing',()=>{
  const list=mergeChannels([],accounts)
  const samples=[
    [{object:'page',entry:[{id:'1',changes:['10','11'].map(form_id=>({field:'leadgen',value:{leadgen_id:'44',form_id}}))},
      {id:'2',messaging:[{sender:{id:'9'},recipient:{id:'2'},message:{mid:'7'}}]}]},['1','2'],['fb_form','ig_form','messenger']],
    [{object:'instagram',entry:[{id:'3',changes:[{field:'comments',value:{id:'8',from:{id:'9'}}}]}]},['3'],['ig_comment']],
    [{object:'whatsapp_business_account',entry:[{id:'9',changes:[{field:'messages',value:{metadata:{phone_number_id:'4'},
      statuses:[{id:'5',status:'sent',timestamp:'1800000000',recipient_id:'123'}]}}]}]},['4'],['whatsapp']],
  ] as const
  for (const [body,ids,channels] of samples) {
    assert.deepEqual(eventAccounts(body),ids)
    assert.deepEqual(deliveries('meta',body,list).map(d=>d.binding.channel),channels)
  }
  assert.throws(()=>mergeChannels([{channel:'ctwa',wid:'other',account:'4'}],accounts))
  assert.throws(()=>mergeChannels([{channel:'ig_dm',wid:'other',account:'3'}],accounts))
  assert.throws(()=>mergeChannels([],accounts,['4']))
  assert.throws(()=>mergeChannels([], [{...accounts[0],forms:['11'],provider:'page',igForms:['11']}]))
  assert.notEqual(verifier('google','key'),verifier('tiktok','key'))
})
test('provider checks verify linked identity and phone with read-only requests',async()=>{
  const request:typeof fetch=async(url,init)=>{
    assert.ok(!init?.method || init.method==='GET')
    assert.equal(init?.redirect,'error')
    assert.doesNotMatch(String(url),/secret/)
    return Response.json({id:'1',name:'Central',instagram_business_account:{id:'3'},display_phone_number:'+1 202 555 0123'})
  }
  assert.equal((await inspectMeta('1','secret','page','3',request))?.label,'Central')
  assert.equal(await inspectMeta('1','secret','page','2',request),null)
  assert.equal(await inspectMeta('2','secret','whatsapp','',request),null)
  assert.equal((await inspectMeta('1','secret','whatsapp','',request))?.label,'+1 202 555 0123')
})

test('callback verification is app specific and ad keys come from the right sender',()=>{
  const token=callbackToken('synthetic-fixture')
  assert.ok(verifies(token,callbackToken('synthetic-fixture')))
  assert.equal(verifies(token,callbackToken('different-fixture')),false)
  assert.equal(verifies('synthetic-fixture',token),false)
  const data={google_key:'google-only'}
  assert.equal(senderKey('google',data,'Bearer unrelated'),'google-only')
  assert.equal(senderKey('tiktok',data,'Bearer tiktok-only'),'tiktok-only')
  assert.equal(senderKey('tiktok',data,'Basic unrelated'),'')
  assert.equal(senderKey('meta',data,'Bearer unrelated'),'')
})
