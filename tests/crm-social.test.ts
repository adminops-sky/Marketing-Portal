import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { connections } from '../modules/crm/social-connections.ts'
import { authenticated, deliveries, fetchForm, formListed, formSource } from '../modules/crm/social-events.ts'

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
test('a WhatsApp username without a phone number still arrives from an ad',()=>{
  const msg={from_user_id:'EG.77',id:'msg',type:'text',timestamp:'1700000000'}, contacts=[{user_id:'EG.77',profile:{name:'Mona',username:'mona.k'}}]
  const [lead]=deliveries('meta',wa({contacts,messages:[{...msg,referral:{source_type:'ad',source_id:'123'}}]}),cfg)
  assert.deepEqual([lead.payload.phone,lead.payload.name,lead.payload.note],['','Mona','WhatsApp username: mona.k'])
  // Without a number nobody knows whose answer it is.
  assert.equal(deliveries('meta',wa({contacts,messages:[msg]}),cfg).length,0)
})
test('Google and TikTok deliveries require the approved secret, and keep every answer',()=>{
  const lead={lead_id:'11',google_key:token,form_id:22,user_column_data:[{column_id:'PHONE_NUMBER',string_value:'+12025550101'},
    {column_id:'EMAIL',string_value:'mona@example.test'},{column_id:'q1',column_name:'Which_car',string_value:'SUV'},{column_id:'q2',string_value:''}]}
  assert.equal(deliveries('google',lead,cfg)[0].payload.phone,'+12025550101')
  assert.equal(deliveries('google',lead,cfg)[0].payload.note,'EMAIL: mona@example.test\nWhich car: SUV')
  assert.throws(()=>deliveries('google',{...lead,google_key:'bad'},cfg))
  // Google tests a form with an invented ID before it is saved. A real lead from another form is kept for review.
  assert.deepEqual(deliveries('google',{...lead,form_id:55,is_test:true},cfg),[])
  assert.throws(()=>deliveries('google',{...lead,google_key:'bad',is_test:true},cfg))
  const [other]=deliveries('google',{...lead,form_id:55},cfg)
  assert.deepEqual([formListed(other.binding,'55'),formListed(other.binding,'22')],[false,true])
  assert.equal(deliveries('tiktok',{advertiser_id:'123',form_id:'22',lead_id:'tt'},cfg,'Bearer a'+token)[0].payload.ref,'tt')
})
test('every form of a connected Page arrives, also one that is not on the list, and own comments do not',()=>{
  const entry={id:account,changes:[{field:'leadgen',value:{leadgen_id:'44',form_id:'22'}},
    {field:'leadgen',value:{leadgen_id:'23',form_id:'33'}},
    {field:'feed',value:{item:'comment',verb:'add',from:{id:account},comment_id:'5'}}]}
  const events=deliveries('meta',{object:'page',entry:[entry]},cfg)
  assert.deepEqual(events.map(({binding,payload})=>[binding.channel,payload.ref,formListed(binding,payload.form)]),[['fb_form','44',true],['fb_form','23',false]])
  // A Page without any form is connected for messages and comments only.
  assert.equal(deliveries('meta',{object:'page',entry:[entry]},cfg.map(b=>b.channel==='fb_form' ? {...b,forms:[]} : b)).length,0)
})
test('a lead form is answered by the connection that lists it, else by one of the same Page',()=>{
  const page=(channel:'fb_form'|'ig_form',forms:string[],id=account)=>({wid,channel,account:id,token,forms})
  const both=[page('fb_form',['22']),page('ig_form',['33'])]
  assert.equal(formSource(both,account,'33','fb_form')?.channel,'ig_form')
  assert.equal(formSource(both,account,'22','ig_form')?.channel,'fb_form')
  // Listed nowhere: the kind the lead is stored under, or the only one that still has forms.
  assert.equal(formSource(both,account,'99','ig_form')?.channel,'ig_form')
  assert.equal(formSource([page('fb_form',[]),page('ig_form',['33'])],account,'99','fb_form')?.channel,'ig_form')
  assert.equal(formSource([page('ig_form',['33'],'999'),page('fb_form',[])],account,'33','fb_form'),undefined)
})
test('a comment cut inside an emoji stays readable for the database',()=>{
  const entry={id:account,changes:[{field:'feed',value:{item:'comment',verb:'add',from:{id:'9'},comment_id:'5',message:'x'.repeat(299)+'😀 yes'}}]}
  const {excerpt}=deliveries('meta',{object:'page',entry:[entry]},cfg)[0].payload
  assert.ok(excerpt.isWellFormed() && excerpt.startsWith('x'.repeat(299)))
})

const formEvent=()=>({binding:cfg.find(b=>b.channel==='fb_form')!,payload:{ref:'44',form:'22',ad:'',received:''}})
test('a form in another language gives name and phone, and the rest becomes the note',async()=>{
  const asked:string[]=[]
  const graph:typeof fetch=async input=>{
    const url=new URL(String(input)); asked.push(url.pathname.split('/').at(-1)!)
    return Response.json(url.pathname.endsWith('/44') ? {id:'44',form_id:'22',field_data:[{name:'الاسم_بالكامل',values:['منى علي']},{name:'رقم_الهاتف',values:['+201000000000']},{name:'المنطقة',values:['الشيخ زايد']}]}
      : {questions:[{key:'الاسم_بالكامل',type:'FULL_NAME'},{key:'رقم_الهاتف',type:'PHONE'},{key:'المنطقة',type:'CUSTOM'}]})
  }
  const lead=await fetchForm(formEvent(),undefined,graph)
  assert.deepEqual([lead.name,lead.phone,lead.note,lead.fetchFailed],['منى علي','+201000000000','المنطقة: الشيخ زايد',undefined])
  assert.deepEqual(asked,['44','22'])
  // An English form needs no second question, and a refused second question does not lose the lead.
  const plain=await fetchForm(formEvent(),undefined,async()=>Response.json({id:'44',form_id:'22',field_data:[{name:'full_name',values:['Mona']},{name:'phone_number',values:['+20']}]}))
  assert.deepEqual([plain.name,plain.phone],['Mona','+20'])
  const half=await fetchForm(formEvent(),undefined,async input=>String(input).includes('/44') ? Response.json({id:'44',form_id:'22',field_data:[{name:'email',values:['a@example.test']}]}) : Response.json({error:{code:200}},{status:403}))
  assert.deepEqual([half.phone,half.note,half.fetchFailed],['','email: a@example.test',undefined])
  // A second question that fails for a moment is asked again later, with the whole lead.
  const later=await fetchForm(formEvent(),undefined,async input=>String(input).includes('/44') ? Response.json({id:'44',form_id:'22',field_data:[]}) : new Response('{}',{status:500}))
  assert.equal(later.fetchFailed,'true')
})
test('a lead Meta does not hand over says why',async()=>{
  const answer=(code:number)=>async()=>Response.json({error:{code}},{status:400})
  for (const [code,why] of [[190,'token'],[200,'access'],[100,'access'],[103,'access'],[2,'true']] as const)
    assert.equal((await fetchForm(formEvent(),undefined,answer(code))).fetchFailed,why)
  const {binding,payload}=formEvent()
  assert.equal((await fetchForm({binding:{...binding,token:undefined},payload},undefined,async()=>assert.fail('asked without a token'))).fetchFailed,'token')
})
