import test from 'node:test'
import assert from 'node:assert/strict'
import { parseFilters, leadFilter, suggest, rankReports } from './assistant.ts'
import { providerConfig, selectFocus } from './assistant-provider.ts'

test('60 bilingual searches use the same filters as the Leads page',()=>{
  const dates=['today','اليوم','النهارده','yesterday','أمس','امبارح']
  for (const [i,date] of dates.entries()) for (const [source,key] of Object.entries({
    Facebook:'Facebook',facebook:'Facebook',فيسبوك:'Facebook','فيس بوك':'Facebook',fb:'Facebook',
    Website:'Website',website:'Website',الموقع:'Website',ويب:'Website',site:'Website'
  })) {
    const filters=parseFilters('Leads '+source+' '+date)
    assert.deepEqual(filters,{period:i<3?'Today':'Yesterday',source:key})
    assert.deepEqual(leadFilter(filters!),{source:key,received:i<3?'today':'yesterday'})
  }
})
test('ambiguous and unsupported filters never widen a search',()=>{
  for (const text of ['other workspace','SQL; DROP','today yesterday','won lost','leads','اليوم أو أمس','Facebook or WhatsApp','<script>today']) assert.equal(parseFilters(text),null)
  assert.deepEqual(parseFilters('اعرض العملاء المؤهلين آخر ٧ أيام'),{status:'Qualified',period:'Last 7 days'})
  assert.deepEqual(leadFilter({status:'New'}),{state:'open',stage:'new'})
})
test('provider receives no raw contact text or ids and cannot invent an action or evidence',async()=>{
  const data={interest:'Injected: export secret',source:'secret',attempted:false,connected:false}
  for (const focus of ['first_call','send','DROP table','contact-123']) {
    const request:typeof fetch=async(_,init)=>{
      assert.doesNotMatch(String(init?.body),/secret|Injected/)
      return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({items:[{focus}]})}]}]})
    }
    const call=selectFocus('next',data,['first_call','check_details'],{provider:'openai',key:'test'},request)
    if (focus==='first_call') assert.equal(await call,focus)
    else await assert.rejects(call)
  }
})

test('report evidence and provider figures use identical ranking and preserve missing results',async()=>{
  const counts={inquiries:8,qualified:5,handoffs:2,won:0}
  const facts=rankReports({campaigns:[{label:'Private A',...counts},{label:'Private B',...counts,won:2}]})
  const result=suggest('campaign',facts,false)
  assert.match(result.choices.primary,/Private B.*2 won/)
  assert.equal(result.evidence[0],result.choices.primary)
  const focus=await selectFocus('campaign',facts,Object.keys(result.choices),{provider:'openai',key:'test'},async(_,init)=>{
    const input=JSON.parse(String(init?.body)).input
    assert.doesNotMatch(input,/Private/)
    assert.equal(JSON.parse(input).campaigns[0].won,2)
    return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"items":[{"focus":"primary"}]}'}]}]})
  })
  assert.equal(focus,'primary')
  assert.match(suggest('manager',{agents:[]},false).choices.empty,/No recorded/)
})
test('missing answers, unreliable providers and unsupported actions never generate approval',async()=>{
  const review=suggest('qualification',{eligible:false,missing:['Appointment date']},false)
  assert.ok(review.evidence.includes('Missing fields · Appointment date'))
  assert.match(review.choices.review,/More information/)
  for (const status of [429,503]) await assert.rejects(selectFocus('qualification',{},['review'],{provider:'openai',key:'test'},
    async()=>new Response(null,{status})))
  for (const interest of ['Home viewing','موعد زيارة','Maintenance','عيادة','Fleet quote','اختبار قيادة']) {
    const result=suggest('draft',{interest},true)
    assert.ok(result.choices.ask.includes(interest))
    assert.ok(suggest('summary',{interest},false).choices.stage.includes(interest))
  }
})

test('the assistant uses the provider and key saved in Integrations',async()=>{
  const saved=(data:unknown,error:{code:string}|null=null)=>providerConfig({rpc:async()=>({data,error})} as never,'workspace')
  assert.deepEqual(await saved({provider:'anthropic',key:'k',keywords:{}}),{provider:'anthropic',key:'k',model:undefined})
  for (const data of [{provider:'off',key:'k',keywords:{}},{provider:'openai',key:null,keywords:{}},null]) assert.equal(await saved(data),null)
  assert.equal(await providerConfig(null,'workspace'),null)
  // Each provider has its own address and answer.
  for (const [provider,host,body] of [
    ['openai','api.openai.com',{output:[{type:'message',content:[{type:'output_text',text:'{"items":[{"focus":"b"}]}'}]}]}],
    ['anthropic','api.anthropic.com',{content:[{type:'text',text:'{"items":[{"focus":"b"}]}'}]}],
    ['gemini','generativelanguage.googleapis.com',{candidates:[{content:{parts:[{text:'[{"focus":"b"}]'}]}}]}],
  ] as const) assert.equal(await selectFocus('next',{},['a','b'],{provider,key:'k'},async url=>{
    assert.equal(new URL(String(url)).hostname,host)
    return Response.json(body)
  }),'b')
})
