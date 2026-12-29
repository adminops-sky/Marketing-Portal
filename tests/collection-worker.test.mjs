import assert from 'node:assert/strict'
import test from 'node:test'
import { processCollectionPage } from '../modules/listening/process-collection.ts'

const job = {run_id:'run-1',platform:'instagram',reference:'synthetic_profile'}
const providers = ['creatorcrawl','scrapecreators']

function worker(t, respond, commit = async () => ({data:0})) {
  const rpc = t.mock.fn(commit)
  const request = t.mock.fn(respond)
  const info = t.mock.method(console,'info',()=>{})
  const error = t.mock.method(console,'error',()=>{})
  return {
    run: (provider, signal) => processCollectionPage({rpc},'workspace',provider,'synthetic-key',job,{request,signal}),
    rpc, request, info, error,
  }
}

for (const provider of providers) {
  test(provider+' settles invalid credentials as restricted and preserves the supplier charge', async t => {
    const fixture = worker(t,async () => Response.json({credits_charged:2},{status:401}))
    assert.equal((await fixture.run(provider)).coverage,'restricted')
    assert.equal(fixture.rpc.mock.callCount(),1)
    assert.deepEqual(fixture.rpc.mock.calls[0].arguments,[
      'finish_collection_page',{rid:job.run_id,result:'restricted',charged:2,evidence:[],continuation:null},
    ])
  })

  test(provider+' respects provider cooldown and redacts telemetry', async t => {
    const fixture = worker(t,async () => Response.json({credits_charged:2,error:'private detail'},
      {status:429,headers:{'Retry-After':'55'}}))
    assert.equal((await fixture.run(provider)).retryAfter,55)
    assert.equal(fixture.request.mock.calls[0].arguments[1].redirect,'error')
    assert.deepEqual(fixture.rpc.mock.calls[0].arguments,[
      'finish_rate_limited_collection_page',{rid:job.run_id,charged:2,retry_seconds:55},
    ])
    const log = fixture.info.mock.calls[0].arguments[1]
    assert.equal(log.provider,provider)
    assert.equal(log.attempt,1)
    assert.ok(log.elapsedMs>=0)
    assert.doesNotMatch(JSON.stringify(log),/private detail|synthetic-key|synthetic_profile/)
  })

  test(provider+' avoids provider calls after deadline and settles an unspent claim', async t => {
    const fixture = worker(t,async () => Response.json({items:[]}))
    const result = await fixture.run(provider,AbortSignal.abort())
    assert.equal(fixture.request.mock.callCount(),0)
    assert.equal(result.coverage,'failed')
    assert.equal(fixture.rpc.mock.callCount(),1)
    assert.equal(fixture.rpc.mock.calls[0].arguments[1].charged,0)
  })

  test(provider+' aborts in-flight work without replaying a possible charge', async t => {
    const controller = new AbortController()
    const fixture = worker(t,async () => {
      controller.abort()
      throw new Error('private provider detail')
    })
    const result = await fixture.run(provider,controller.signal)
    assert.equal(fixture.request.mock.callCount(),1)
    assert.equal(fixture.request.mock.calls[0].arguments[1].signal.aborted,true)
    assert.equal(result.coverage,'failed')
    assert.equal(fixture.rpc.mock.callCount(),1)
    assert.equal(fixture.rpc.mock.calls[0].arguments[1].charged,null)
    assert.doesNotMatch(JSON.stringify(fixture.error.mock.calls[0].arguments),/private provider detail/)
  })
}

test('only the storage RPC retries if the first commit response is lost', async t => {
  let commits = 0
  const fixture = worker(t,async () => Response.json({items:[],credits_charged:1}),
    async () => ++commits===1 ? {error:{code:'unavailable'}} : {data:0})
  assert.equal((await fixture.run('creatorcrawl')).coverage,'complete')
  assert.equal(fixture.request.mock.callCount(),1)
  assert.equal(commits,2)
  assert.deepEqual(fixture.rpc.mock.calls[0].arguments,fixture.rpc.mock.calls[1].arguments)
})

test('three storage failures give up without another supplier request', async t => {
  const fixture = worker(t,async () => Response.json({items:[]}),async () => ({error:{code:'unavailable'}}))
  await assert.rejects(fixture.run('creatorcrawl'),/storage unavailable/)
  assert.equal(fixture.request.mock.callCount(),1)
  assert.equal(fixture.rpc.mock.callCount(),3)
})

test('a found video is saved with the market read by AI, and without its writer',async t=>{
  const video={id:'7300000000000000001',text:'خدمة سيئة جدا',url:'https://www.tiktok.com/@private.person/video/7300000000000000001',author:{handle:'private.person'}}
  const rows=[{index:0,topic:'service',segment:'customer experience',sentiment:'negative',summary:'شكوى من الخدمة',emergency:false}]
  let input
  const answers={worker_market:'Flats in New Cairo',worker_signal_classification_with_topics:{keywords:{},key:'synthetic-ai-key',provider:'gemini'},read_collection_classifications:[],worker_competitor_posts:[],finish_collection_page:1}
  const rpc=t.mock.fn(async name=>({data:answers[name],error:null}))
  t.mock.method(console,'info',()=>{})
  const settled=await processCollectionPage({rpc},'workspace','creatorcrawl','synthetic-key',{...job,platform:'tiktok_search',reference:'شقق للبيع'},{env:{},request:async(url,init)=>{
    if (String(url).startsWith('https://api.creatorcrawl.com/')) return Response.json({data:[video],meta:{},page:{cursor:null,has_more:false}},{headers:{'X-Credits-Used':'1'}})
    input=JSON.parse(JSON.parse(init.body).contents[0].parts[0].text)
    return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(rows)}]}}]})
  }})
  assert.equal(settled.coverage,'complete')
  assert.deepEqual(input,{market:'Flats in New Cairo',posts:[{index:0,text:video.text}]})
  const saved=rpc.mock.calls.map(call=>call.arguments).find(([name])=>name==='finish_collection_page')[1]
  assert.equal(saved.charged,1)
  assert.equal(saved.evidence[0].url,'https://www.tiktok.com/@_/video/'+video.id)
  assert.equal(saved.evidence[0].alert_type,'complaint')
  assert.equal(saved.evidence[0].classification_method,'gemini-flash')
  assert.doesNotMatch(JSON.stringify(rpc.mock.calls.map(call=>call.arguments)),/private/)
})

test('a page that was never asked for costs nothing',async t=>{
  const fixture=worker(t,async()=>assert.fail('no request may be sent'))
  await processCollectionPage({rpc:fixture.rpc},'workspace','creatorcrawl','synthetic-key',{...job,parent_signal_id:'post',parent_url:null},{request:fixture.request})
  assert.equal(fixture.request.mock.callCount(),0)
  assert.equal(fixture.rpc.mock.calls[0].arguments[1].charged,0)
})
