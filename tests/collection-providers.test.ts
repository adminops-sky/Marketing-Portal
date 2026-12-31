import assert from 'node:assert/strict'
import test from 'node:test'
import { collectProviderPage, collectionProviders } from '../modules/listening/creatorcrawl.ts'
import { validateReference, type Platform } from '../modules/listening/scrapecreators.ts'
import { platformNames } from '../modules/listening/signal-labels.ts'

const read=async(provider:typeof collectionProviders[number],input:{platform:Platform;reference:string;cursor?:string|null;parentUrl?:string},answer:unknown,init?:ResponseInit)=>{
  const calls:URL[]=[]
  const result=await collectProviderPage(provider,{cursor:null,...input},'synthetic-key',async url=>{
    calls.push(new URL(String(url)))
    return typeof answer==='string' ? new Response(answer,init) : Response.json(answer,init)
  })
  assert.equal(calls.length,1)
  return {result,url:calls[0]}
}

test('a search word keeps its spaces, letters and case, and anything the database refuses is refused here',()=>{
  for (const [typed,kept] of [['  شقق للبيع ','شقق للبيع'],['New Cairo flats','New Cairo flats'],['ab','ab'],['🏠🏠','🏠🏠'],['ش'.repeat(80),'ش'.repeat(80)]])
    assert.equal(validateReference('tiktok_search',typed),kept)
  for (const typed of ['','a',' a ','@someone','flats @someone','flats\nx','flats\u0000x','flats\u2028x','x'.repeat(81)])
    assert.throws(()=>validateReference('tiktok_search',typed),/search word of 2 to 80 letters/)
  assert.equal(validateReference('tiktok','@Some.One'),'some.one')
  assert.throws(()=>validateReference('tiktok','شقق للبيع'),/Only English letters/)
  assert.throws(()=>validateReference('facebook_page','https://www.facebook.com/somepage'),/not the whole link/)
  assert.throws(()=>validateReference('facebook_group','somegroup'),/number of the group/)
  assert.equal(platformNames.tiktok_search,'TikTok search')
})

const video=(id:string,fields:object={})=>({id,text:'شقة في القاهرة الجديدة',url:'https://www.tiktok.com/@private.person/video/'+id,created_at:'2026-12-20T10:00:00.000Z',
  like_count:12,comment_count:3,share_count:0,save_count:4,view_count:900,author:{handle:'private.person',name:'Private Person'},hashtags:[],media:{},mentions:[],music:null,
  platform:'tiktok',type:'video',duration_seconds:21,...fields})

test('a TikTok search brings videos without their writer, page by page',async()=>{
  const {result,url}=await read('creatorcrawl',{platform:'tiktok_search',reference:'شقق للبيع',cursor:'10'},
    {data:[video('7300000000000000001'),video('7300000000000000001'),video('private.person')],meta:{},page:{cursor:'20',has_more:true}},{headers:{'X-Credits-Used':'1'}})
  assert.equal(url.origin+url.pathname,'https://api.creatorcrawl.com/tiktok/search/keyword')
  assert.deepEqual(Object.fromEntries(url.searchParams),{query:'شقق للبيع',region:'EG',date_posted:'this-month',sort_by:'date-posted',cursor:'10'})
  assert.deepEqual(result,{coverage:'partial',credits:1,cursor:'20',items:[{external_id:'7300000000000000001',content:'شقة في القاهرة الجديدة',search_text:'شقة في القاهرة الجديدة',
    url:'https://www.tiktok.com/@_/video/7300000000000000001',published_at:'2026-12-20T10:00:00.000Z',reactions:12,comment_count:3,shares:0,views:900}]})
  assert.doesNotMatch(JSON.stringify(result),/private/i)

  const last=await read('creatorcrawl',{platform:'tiktok_search',reference:'flats'},{data:[],meta:{},page:{cursor:'20',has_more:false}})
  assert.deepEqual(last.result,{coverage:'complete',credits:1,cursor:null,items:[]})
})

test('an answer in which no post can be read is a failure, not a page without news',async()=>{
  for (const provider of collectionProviders) {
    const page={platform:'instagram',reference:'synthetic_profile'} as const, items=[{id:'1',text:'One',created_at:1767000000},{id:'2',text:'Two',view_count:'120'}]
    const {result}=await read(provider,page,{items,credits_charged:1,cursor:'20'})
    assert.deepEqual(result,{coverage:'failed',credits:1,items:[],cursor:null},provider)
    // One readable post is enough to go on.
    assert.equal((await read(provider,page,{items:[...items,{id:'3',text:'Three'}],credits_charged:1})).result.coverage,'partial',provider)
  }
  assert.equal((await read('creatorcrawl',{platform:'tiktok_search',reference:'flats'},{data:[video('not.a.number')]})).result.coverage,'failed')
})

test('comments of a found video are read through its link without a name',async()=>{
  const parentUrl='https://www.tiktok.com/@_/video/7300000000000000001'
  const {result,url}=await read('creatorcrawl',{platform:'tiktok_search',reference:'flats',parentUrl},{data:[{id:'55',text:'بكام؟',like_count:1,author:{handle:'private.person'}}],page:{cursor:null}})
  assert.equal(url.pathname,'/v2/tiktok/video/comments')
  assert.deepEqual(Object.fromEntries(url.searchParams),{url:parentUrl})
  assert.equal(result.items[0].url,parentUrl)
  assert.doesNotMatch(JSON.stringify(result),/private/)
})

test('ScrapeCreators never gets a TikTok search',async()=>{
  await assert.rejects(async()=>collectProviderPage('scrapecreators',{platform:'tiktok_search',reference:'flats',cursor:null},'synthetic-key',
    async()=>assert.fail('no request may be sent')),/use CreatorCrawl/)
})

test('a refusal is free unless the answer names a price, and an unknown price stays unknown',async()=>{
  const page={platform:'instagram',reference:'synthetic_profile'} as const
  const charged=async(provider:typeof collectionProviders[number],answer:unknown,init?:ResponseInit)=>(await read(provider,page,answer,init)).result.credits
  for (const provider of collectionProviders) {
    for (const status of [401,402,403,429]) {
      assert.equal(await charged(provider,{success:false},{status}),0,provider+' '+status)
      assert.equal(await charged(provider,'<html>',{status}),0,provider+' '+status+' without a readable answer')
      assert.equal(await charged(provider,{success:false,errorStatus:status}),0,provider+' '+status+' inside the answer')
      assert.equal(await charged(provider,{credits_charged:2},{status}),2,provider+' '+status+' with a price')
    }
    for (const status of [400,404,500]) assert.equal(await charged(provider,{success:false},{status}),null,provider+' '+status)
    assert.equal(await charged(provider,'<html>'),null,provider+' broken answer')
    assert.equal(await charged(provider,{items:[],credits_charged:3}),3)
    assert.equal((await read(provider,page,{errorStatus:402})).result.coverage,'credits_exhausted')
  }
  // CreatorCrawl names the price in a header, and in "meta".
  assert.equal(await charged('creatorcrawl',{data:[]},{headers:{'X-Credits-Used':'2'}}),2)
  assert.equal(await charged('creatorcrawl',{data:[]},{headers:{'X-Credits-Charged':'2'}}),2)
  assert.equal(await charged('creatorcrawl',{data:[],meta:{credits_used:2}}),2)
  assert.equal(await charged('creatorcrawl',{data:[],meta:{credits_charged:2}}),2)
  assert.equal(await charged('creatorcrawl',{},{status:403,headers:{'X-Credits-Used':'1'}}),1)
  assert.equal(await charged('creatorcrawl',{data:[],meta:{credits_used:'many'}},{headers:{'X-Credits-Used':'many'}}),1)
})
