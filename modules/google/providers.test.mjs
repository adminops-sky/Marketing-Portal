import {test} from 'node:test'
import assert from 'node:assert/strict'
import {listGoogleResources, verifyGoogleResource} from './providers.ts'

const connection = {config:{adsVersion:'v26'},token:'fixture'}

test('Google resource errors distinguish project, scope, resource and customer access',async t=>{
  const request = t.mock.method(globalThis,'fetch')
  for (const [source,id,reason,code] of [
    ['ga4','123456','SERVICE_DISABLED','apiDisabled'],
    ['tag_manager','accounts/123/containers/456','ACCESS_TOKEN_SCOPE_INSUFFICIENT','scope'],
    ['ads','1234567890','USER_PERMISSION_DENIED','adsCustomer'],
    ['search_console','https://example.org','forbidden','permission'],
  ]) {
    request.mock.mockImplementation(async()=>Response.json({error:{details:[{reason}]}},{status:403}))
    await assert.rejects(verifyGoogleResource(connection,source,id,null),{code})
  }
})

test('Search Console keeps the exact verified prefix',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({siteEntry:[
    {permissionLevel:'siteFullUser',siteUrl:'https://example.org/'},
  ]}))
  const resource = await verifyGoogleResource(connection,'search_console','https://example.org',null)
  assert.equal(resource.id,'https://example.org/')
})

test('Ads discovery preserves the manager login for its client',async t=>{
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url.endsWith('listAccessibleCustomers')) return Response.json({resourceNames:['customers/1234567890']})
    assert.equal(options.headers.get('login-customer-id'),'1234567890')
    return Response.json({results:[{customerClient:{id:'1234567891',currencyCode:'EGP',timeZone:'Africa/Cairo'}}]})
  })
  const [client] = await listGoogleResources(connection,'ads',null)
  assert.equal(client.id,'1234567891')
  assert.equal(client.managerId,'1234567890')
})
