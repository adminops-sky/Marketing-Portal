import assert from 'node:assert/strict'
import { test } from 'node:test'
import { seal, unseal, verifyPage, sendConversion } from './meta-events.ts'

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
