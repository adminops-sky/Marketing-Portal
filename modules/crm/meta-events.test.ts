import assert from 'node:assert/strict'
import { test } from 'node:test'
import { needsToken, seal, unseal, verifyPage, sendConversion, subscribePage, tokenProblem } from './meta-events.ts'
import { otherAnswers } from './social-events.ts'

test('Meta credentials are private, workspace, Page and purpose bound',()=>{
  const key=Buffer.alloc(32,5).toString('base64')
  const token='secret12345678901234567890'
  const blob=seal('A','1','page',token,key)
  assert.ok(!blob.includes(token))
  assert.notEqual(blob,seal('A','1','page',token,key))
  assert.equal(unseal('A','1','page',blob,key),token)
  assert.throws(()=>unseal('B','1','page',blob,key))
  assert.throws(()=>unseal('A','2','page',blob,key))
  assert.throws(()=>unseal('A','1','dataset',blob,key))
  assert.throws(()=>seal('A','1','page',token,''))
})

test('Page identity must match and conversion events send CRM stage with stable Facebook reference only',async()=>{
  const token='secret12345678901234567890'
  const job={id:'event-1',lease:'one',wid:'A',account:'123',dataset:'456',secret:'encrypted',
    ref:'99999999999999999',event:'QualifiedLead',time:1800000000,phone:'private',name:'private'}
  assert.equal(await verifyPage('123',token,async()=>Response.json({id:'124'})),false)
  const request:typeof fetch=async(url,options)=>{
    assert.match(String(url),/^https:\/\/graph.facebook.com\/v\d+\.0\/456\/events$/)
    assert.equal(options?.redirect,'error')
    assert.equal(options?.headers && new Headers(options.headers).get('authorization'),'Bearer '+token)
    assert.deepEqual(JSON.parse(String(options?.body)),{data:[{
      event_id:'event-1',event_name:job.event,event_time:job.time,action_source:'system_generated',
      user_data:{lead_id:job.ref},custom_data:{event_source:'crm',lead_event_source:'Marketing Portal'},
    }]})
    return Response.json({events_received:1})
  }
  assert.equal(await sendConversion(job,token,request),'sent')
  assert.equal(await sendConversion(job,token,async()=>new Response(null,{status:429})),'retry')
  assert.equal(await sendConversion(job,token,async()=>new Response(null,{status:401})),'failed')
})

test('A saved Page is subscribed to forms, comments and messages with its own token',async()=>{
  const token='secret12345678901234567890'
  let asked=''
  const accept:typeof fetch=async(url,options)=>{
    asked=options?.method+' '+url
    assert.equal(new Headers(options?.headers).get('authorization'),'Bearer '+token)
    assert.equal(JSON.parse(String(options?.body)).subscribed_fields,'leadgen,feed,messages')
    return Response.json({success:true})
  }
  assert.equal(await subscribePage('123',token,accept,'app-secret'),'leadgen,feed,messages')
  assert.match(asked,/^POST https:\/\/graph\.facebook\.com\/v\d+\.0\/123\/subscribed_apps$/)
  assert.equal(await subscribePage('123',token,async()=>new Response('{}',{status:403})),'')
  assert.equal(await subscribePage('123',token,async()=>{throw Error('offline')}),'')
  // Without the permission for messages Meta refuses everything, so the lead forms are asked for alone.
  const leadsOnly:typeof fetch=async(_,options)=>JSON.parse(String(options?.body)).subscribed_fields==='leadgen' ? Response.json({success:true}) : new Response('{}',{status:403})
  assert.equal(await subscribePage('123',token,leadsOnly),'leadgen')
  // A Page for comments and messages only needs no right to read leads.
  const noLeads:typeof fetch=async(_,options)=>JSON.parse(String(options?.body)).subscribed_fields.includes('leadgen') ? new Response('{}',{status:403}) : Response.json({success:true})
  assert.equal(await subscribePage('123',token,noLeads,undefined,false),'feed,messages')
})

test('The first lead form of a connected Page needs the Page token again, so Facebook starts to send its leads',()=>{
  assert.equal(needsToken({forms:[]},true,''),true)
  assert.equal(needsToken({forms:[],igForms:[]},true,''),true)
  assert.equal(needsToken(undefined,false,''),true)
  assert.equal(needsToken({forms:['1'],instagram:'7'},true,'8'),true)
  // Facebook sends the leads of every form of a Page, so one more form of either kind needs nothing.
  assert.equal(needsToken({forms:['1']},true,''),false)
  assert.equal(needsToken({forms:[],igForms:['2'],instagram:'7'},true,'7'),false)
  assert.equal(needsToken({forms:[]},false,''),false)
})
test('A Page token that ends or cannot read leads is refused with the reason',async()=>{
  const app={appId:'55',secret:'app-secret'}
  const debug=(data:object):typeof fetch=>async(url,options)=>{
    assert.match(String(url),/\/debug_token\?input_token=page-token$/)
    assert.equal(new Headers(options?.headers).get('authorization'),'Bearer 55|app-secret')
    return Response.json({data})
  }
  const good={is_valid:true,expires_at:0,scopes:['leads_retrieval']}
  assert.equal(await tokenProblem('page-token',app,true,debug(good)),null)
  assert.match(await tokenProblem('page-token',app,true,debug({...good,expires_at:1798761600})) ?? '',/stops working on 2027-01-01/)
  assert.match(await tokenProblem('page-token',app,true,debug({...good,is_valid:false})) ?? '',/no longer works/)
  assert.match(await tokenProblem('page-token',app,true,debug({...good,scopes:[]})) ?? '',/leads_retrieval/)
  assert.equal(await tokenProblem('page-token',app,false,debug({...good,scopes:[]})),null)
  // Without an answer nothing is known, and the token is taken as it is.
  assert.equal(await tokenProblem('page-token',{secret:'x'},true,async()=>assert.fail('asked without an app')),null)
  assert.equal(await tokenProblem('page-token',app,true,async()=>{throw Error('offline')}),null)
})

test('The other answers of a form are kept as one note',()=>{
  assert.equal(otherAnswers([{name:'full_name',values:['Mona']},{name:'phone_number',values:['+20']},
    {name:'preferred_area',values:['New Cairo','Zayed']},{name:'budget',values:[]},{name:'email',values:[' a@example.test ']}]),
    'preferred area: New Cairo, Zayed\nemail: a@example.test')
  assert.equal(otherAnswers(undefined),'')
})
