import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getMetaConfig, metaLoginUrl } from '../modules/meta/oauth.ts'
import { exchangeTikTok, ownedTikTokProfile, revokeTikTok, syncTikTokReport, tiktokLoginUrl, tiktokReport } from '../modules/meta/tiktok.ts'
import { readOwnedMeta } from '../modules/meta/meta-insights.ts'
import { observationWindow, reportRows } from '../modules/meta/social-math.ts'

const config={key:'demo',secret:'fixture',callback:'https://example.test/api/auth/tiktok/callback'}
const token={open_id:'one',scope:'user.info.basic,user.info.stats,video.list',access_token:'new',refresh_token:'new-refresh',
  expires_in:86400,refresh_expires_in:172800}
const user={open_id:'one',display_name:'Demo',follower_count:45,video_count:3,likes_count:26}
const ok=data=>Response.json({data,error:{code:'ok'}})

test('Facebook login uses the canonical callback for each environment, including reconnect',()=>{
  const credentials={META_APP_ID:'123456',META_APP_SECRET:'fixture-only-secret'}
  for (const origin of ['http://localhost:3000','https://marketing-portal-brown.vercel.app']) {
    const app=getMetaConfig({...credentials,APP_URL:origin+'/'})
    assert.ok(app)
    assert.equal(app.callback,origin+'/api/auth/meta/callback')
    assert.equal(app.secure,origin.startsWith('https:'))
    for(const retry of [false,true]) {
      const target=metaLoginUrl(app,'state',retry,true,true)
      assert.deepEqual(target.searchParams.getAll('redirect_uri'),[app.callback])
      assert.equal(target.searchParams.get('client_id'),credentials.META_APP_ID)
      assert.equal(target.href.includes(credentials.META_APP_SECRET),false)
    }
  }
  // A mistyped version falls back, so it does not switch the whole app off.
  assert.equal(getMetaConfig({...credentials,APP_URL:'http://localhost:3000',META_GRAPH_VERSION:'26.0'}).version,'v26.0')
  assert.equal(getMetaConfig({...credentials,APP_URL:'https://marketing-portal-sky-test.vercel.app'}),null)
  assert.equal(getMetaConfig({...credentials,APP_URL:'http://localhost:3000',VERCEL_ENV:'production'}),null)
})

test('TikTok requests only display scopes and exchanges a code for time-bounded credentials',async()=>{
  const login=tiktokLoginUrl(config,'state')
  assert.equal(login.searchParams.get('scope'),token.scope)
  assert.equal(login.searchParams.get('state'),'state')
  assert.equal(login.searchParams.has('client_secret'),false)
  const session=await exchangeTikTok(config,{code:'login'},async(url,{body})=>{
    assert.equal(url.pathname,'/v2/oauth/token/')
    assert.equal(body.get('redirect_uri'),config.callback)
    return Response.json(token)
  },0)
  assert.equal(session.expires_at,'1970-01-02T00:00:00.000Z')
  assert.equal(session.refresh_until,'1970-01-03T00:00:00.000Z')
})

test('TikTok refresh rotates the refresh token and refuses grant, subject or scope mismatch',async()=>{
  const request={open_id:'one',refresh_token:'old'}
  const fresh=await exchangeTikTok(config,request,async(_url,{body})=>{
    assert.equal(body.get('refresh_token'),'old')
    assert.equal(body.get('grant_type'),'refresh_token')
    return Response.json(token)
  })
  assert.equal(fresh.refresh_token,'new-refresh')
  for (const change of [{open_id:'two'},{scope:'user.info.basic'}]) {
    await assert.rejects(exchangeTikTok(config,request,async()=>Response.json({...token,...change})),{reason:'access'})
  }
  await assert.rejects(exchangeTikTok(config,request,async()=>Response.json({error:'invalid_grant'},{status:400})),{reason:'access'})
  await assert.rejects(ownedTikTokProfile(token,async()=>ok({user:{...user,open_id:'two'}})),{reason:'access'})
  // The key or secret of the portal is wrong. The person who signed in did nothing wrong.
  await assert.rejects(exchangeTikTok(config,request,async()=>Response.json({error:'invalid_client'},{status:401})),{reason:'issuer'})
})

test('a title cut inside an emoji can still be stored',async()=>{
  const title='x'.repeat(179)+'😀'
  const report=await tiktokReport(token,async url=>ok(url.pathname.includes('user/') ? {user} : {videos:[{id:'1',create_time:1700000000,title}],has_more:false}))
  assert.ok(report.posts[0].title.isWellFormed())
})

test('TikTok follows video cursors, deduplicates overlapping pages and keeps unknown counts distinct from zero',async()=>{
  const cursors=[]
  const result=await tiktokReport(token,async(url,{body,headers})=>{
    assert.equal(headers.Authorization,'Bearer new')
    if (url.pathname==='/v2/user/info/') return ok({user})
    assert.equal(url.pathname,'/v2/video/list/')
    const {cursor}=JSON.parse(body)
    cursors.push(cursor)
    const videos=(cursor?['2','3']:['1','2']).map(id=>({id,create_time:1765000000,like_count:0}))
    return ok({videos,cursor:10,has_more:!cursor})
  })
  assert.deepEqual(cursors,[undefined,10])
  assert.equal(result.posts.length,3)
  assert.equal(result.posts[0].likes,0)
  assert.equal(result.posts[0].views,null)
  assert.equal(result.partial,true)
})

test('TikTok bounds stalled pagination, handles throttling, timeout and revocation without recording payloads',async()=>{
  let calls=0
  const result=await tiktokReport(token,async(url)=>{
    calls++
    return url.pathname.includes('video')?ok({videos:[],cursor:30,has_more:true}):ok({user})
  })
  assert.equal(calls,3)
  assert.ok(result.partial)
  await assert.rejects(tiktokReport(token,async()=>new Response(null,{status:429})),{reason:'rate'})
  await assert.rejects(tiktokReport(token,async()=>{throw new Error('sensitive')}),{reason:'unavailable',message:'TikTok request failed'})
  for (const accepted of [new Response(null,{status:204}), new Response(''), Response.json({})]) {
    await revokeTikTok(config,'new',async(url,{body})=>{
      assert.equal(url.pathname,'/v2/oauth/revoke/')
      assert.equal(body.get('token'),'new')
      return accepted
    })
  }
  await assert.rejects(revokeTikTok(config,'new',async()=>Response.json({error:'invalid_request'})),{reason:'unavailable'})
  await assert.rejects(revokeTikTok(config,'new',async()=>new Response('unexpected payload')),{reason:'unavailable'})
})

test('TikTok without optional statistics still shows authorized videos and distinguishes lost scope',async()=>{
  const grant={...token,scope:'user.info.basic,video.list'}
  const credential=await exchangeTikTok(config,{code:'login'},async()=>Response.json(grant))
  const result=await tiktokReport(credential,async(url)=>{
    if (url.pathname.includes('/user/')) {
      assert.equal(url.searchParams.get('fields'),'open_id,display_name')
      return ok({user:{open_id:'one',display_name:'Demo'}})
    }
    return ok({videos:[{id:'1',create_time:1765000000,view_count:17}],has_more:false})
  })
  assert.deepEqual(result.metrics,{followers:null,posts:null,likes:null})
  assert.equal(result.posts[0].views,17)
  assert.equal(result.partial,true)
  await assert.rejects(tiktokReport(credential,async()=>Response.json(
    {error:{code:'scope_permission_missed'}},{status:400})),{reason:'access'})
})

test('TikTok refreshes an invalid access token once and reads again only after saving the rotated grant',async()=>{
  const current={open_id:'one',scope:token.scope,access_token:'old',refresh_token:'old-refresh',
    expires_at:'1970-01-02T00:00:00.000Z',refresh_until:'1970-01-03T00:00:00.000Z'}
  for (const currentLease of [true,false]) {
    const order=[]
    const result=await syncTikTokReport(config,current,async credential=>{
      assert.equal(credential.refresh_token,'new-refresh')
      order.push('save')
      return currentLease
    },async(url,{body,headers})=>{
      if (url.pathname.includes('/oauth/')) {
        assert.equal(body.get('refresh_token'),'old-refresh')
        order.push('rotate')
        return Response.json(token)
      }
      if (headers.Authorization==='Bearer old') {
        order.push('old')
        return Response.json({error:{code:'access_token_invalid'}},{status:401})
      }
      if (url.pathname.includes('/user/')) {
        order.push('profile')
        return ok({user})
      }
      order.push('videos')
      return ok({videos:[],has_more:false})
    },0)
    assert.deepEqual(order,currentLease?['old','rotate','save','profile','videos']:['old','rotate','save'])
    if (currentLease) assert.equal(result.metrics.followers,45)
    else assert.equal(result,null)
  }
  let requests=0
  await assert.rejects(syncTikTokReport(config,current,async()=>true,async(url)=>{
    requests++
    return url.pathname.includes('/oauth/') ? Response.json(token)
      : Response.json({error:{code:'access_token_invalid'}},{status:401})
  },0),{reason:'expired'})
  assert.equal(requests,3)
})

const graph={version:'v26.0'}
test('Facebook stores one copy of each post and keeps optional video analytics independent of Page totals',async()=>{
  const after=[]
  const result=await readOwnedMeta(graph,'facebook','123','fixture',async(url)=>{
    assert.equal(url.hostname,'graph.facebook.com')
    if (url.pathname.endsWith('/123')) return Response.json({id:'123',followers_count:104})
    if (url.pathname.endsWith('/insights')) {
      const data=url.searchParams.get('metric').split(',').map(name=>({name,values:[{value:name==='page_video_views'?50:120}]}))
      return Response.json({data})
    }
    const cursor=url.searchParams.get('after')
    after.push(cursor)
    return Response.json({data:[{id:'567',created_time:'2026-05-11T00:00:00Z',reactions:{summary:{total_count:0}}}],
      paging:cursor?{}:{next:'https://example.test/ignore',cursors:{after:'page2'}}})
  })
  assert.deepEqual(after,[null,'page2'])
  assert.equal(result.posts.length,1)
  assert.equal(result.posts[0].likes,0)
  assert.equal(result.metrics.videoViews,50)
  assert.equal(result.metrics.views,120)
})

test('Instagram falls back to basic content on missing insight permissions and exposes partial coverage',async()=>{
  const result=await readOwnedMeta(graph,'instagram','123','fixture',async(url)=>{
    if (url.pathname.endsWith('/123')) return Response.json({id:'123',followers_count:50})
    if (url.pathname.endsWith('/media')&&!url.searchParams.get('fields').includes('insights')) {
      return Response.json({data:[{id:'321',timestamp:'2026-05-11T00:00:00Z',like_count:9}]})
    }
    return Response.json({error:{code:200}},{status:403})
  })
  assert.equal(result.partial,true)
  assert.equal(result.metrics.followers,50)
  assert.equal(result.metrics.reach,null)
  assert.equal(result.posts[0].likes,9)
  assert.equal(result.posts[0].saves,null)
})

test('an unsupported optional Instagram profile metric does not erase the core daily figures',async()=>{
  const requested=[]
  const result=await readOwnedMeta(graph,'instagram','123','fixture',async(url)=>{
    if (url.pathname.endsWith('/123')) return Response.json({id:'123',followers_count:55,media_count:8})
    if (url.pathname.endsWith('/media')) return Response.json({data:[]})
    const metric=url.searchParams.get('metric')
    if (metric==='follower_demographics' || url.searchParams.get('metric_type')==='time_series') return Response.json({data:[]})
    requested.push(metric)
    if (metric.includes('profile_views')) return Response.json({error:{code:100}},{status:400})
    return Response.json({data:metric.split(',').map(name=>({name,total_value:{value:43}}))})
  })
  assert.deepEqual(requested,['reach,views,total_interactions,profile_views,saves,shares','reach,views,total_interactions'])
  assert.equal(result.metrics.views,43)
  assert.equal(result.metrics.reach,43)
  assert.equal(result.metrics.profileViews,null)
  assert.equal(result.partial,true)
})

test('Meta expired credentials, identity mismatch and rate limits remain distinct from a partial snapshot',async()=>{
  for (const [status,body,reason] of [[401,{error:{code:190}},'expired'],[200,{id:'456'},'mismatch'],[429,{},'rate']]) {
    await assert.rejects(readOwnedMeta(graph,'facebook','123','fixture',async()=>Response.json(body,{status})),{reason})
  }
})

test('Meta ads keeps account and ad grain separate with source currency and conversions by type',async()=>{
  const base={date_start:'2026-05-01',date_stop:'2026-05-30',account_currency:'EGP',spend:'50.50',
    impressions:'2000',clicks:'65',conversions:[{action_type:'purchase',value:'1'}],actions:[{action_type:'link_click',value:'60'},{action_type:'lead',value:'2'}]}
  const result=await readOwnedMeta(graph,'meta_ads','123','fixture',async(url)=>{
    const row=url.searchParams.get('level')==='account'?base:{...base,ad_id:'3',ad_name:'Ad 3',campaign_name:'Launch'}
    return Response.json({data:[row],paging:row.ad_id && !url.searchParams.has('after')
      ?{next:'https://example.test/ignore',cursors:{after:'page2'}}:undefined})
  })
  assert.equal(result.metrics.spend,50.5)
  assert.equal(result.metrics.currency,'EGP')
  assert.deepEqual(result.metrics.conversions,[{type:'lead',count:2},{type:'purchase',count:1}])
  assert.equal(result.posts.length,1)
  assert.equal(result.posts[0].title,'Launch / Ad 3')
})

test('Cairo snapshot windows rank in-period content only and never combine different currencies',()=>{
  const range=observationWindow('7',null,new Date('2026-01-13T23:00:00Z'))
  assert.deepEqual([range.start,range.end,range.previous],['2026-01-08','2026-01-14','2026-01-01'])
  const content=[{published:'2026-01-07T23:00:00Z',views:12},{published:'2026-01-07T21:00:00Z',views:99},
    {published:'2026-01-10T08:00:00Z',views:20}]
  const rows=[{day:range.end,metrics:{followers:22,currency:'EGP',spend:33},content},
    {day:range.previousEnd,metrics:{followers:20,currency:'USD',spend:21},content:[]}]
  const report=reportRows(rows,range,'tiktok')
  assert.deepEqual(report.top.map(row=>row.views),[20,12])
  assert.equal(report.delta('followers'),2)
  assert.equal(report.delta('likes'),null)
  assert.equal(report.points.filter(item=>item.value===null).length,6)
  assert.equal(reportRows(rows,range,'meta_ads').delta('spend'),null)
})

test('paid trend omits days with a different or missing currency and uses the latest observation',()=>{
  const range=observationWindow('7','2026-01-14',new Date('2026-01-14T12:00:00Z'))
  const rows=[
    {day:'2026-01-11',metrics:{spend:20,currency:'USD'}},
    {day:'2026-01-12',metrics:{spend:30}},
    {day:'2026-01-13',metrics:{spend:0,currency:'EGP'}},
    {day:'2026-01-14',metrics:{spend:42,currency:'EGP'}},
    {day:'2026-01-07',metrics:{spend:17,currency:'EGP'}},
  ]
  const report=reportRows(rows,range,'meta_ads')
  assert.deepEqual(report.points.slice(-4).map(point=>point.value),[null,null,0,42])
  assert.equal(report.delta('spend'),25)
  assert.deepEqual(report.previousFor('spend').at(-1),{day:'2026-01-07',value:17})
  assert.equal(report.current.day,range.end)
})

test('a social series distinguishes observed dates from gaps and counts previous coverage separately',()=>{
  const range=observationWindow('7','2026-01-14',new Date('2026-01-14T12:00:00Z'))
  const rows=['2026-01-14','2026-01-13','2026-01-07','2025-12-30'].map(day=>({day,metrics:{followers:0}}))
  const report=reportRows(rows,range,'facebook')
  assert.equal(report.observed,2)
  assert.equal(report.previousObserved,1)
  assert.equal(report.delta('followers'),0)
})

test('Meta backfills dated provider periods without inventing follower observations or losing zeros', async()=>{
  const now=Date.parse('2026-05-11T12:00:00Z')
  const range=observationWindow('7',null,new Date(now))
  for(const provider of ['facebook','instagram']) {
    const metric=provider==='facebook'?'page_media_view':'reach'
    let historyRequests=0
    const report=await readOwnedMeta(graph,provider,'123','fixture',async(url)=>{
      if(url.pathname.endsWith('/123')) return Response.json({id:'123',followers_count:2,media_count:0})
      const params=url.searchParams
      if(!params.get('metric')?.includes(metric) || params.get('metric_type')==='total_value') return Response.json({data:[]})
      historyRequests++
      assert.equal(params.get('period'),'day')
      if(provider==='instagram') assert.equal(params.get('metric_type'),'time_series')
      assert.equal(Number(params.get('until'))-Number(params.get('since')),86400*(provider==='facebook'?90:30))
      return Response.json({data:[{name:metric,values:[
        {value:5,end_time:'2026-05-09T07:00:00+0000'},
        {value:0,end_time:'2026-05-09T07:00:00+0000'},
        {value:37,end_time:'2026-05-10T07:00:00Z'},
        {value:999,end_time:'not-a-date'},
        {value:999,end_time:'2026-05-14T07:00:00Z'},
      ]}]})
    },now)
    assert.equal(historyRequests,1)
    assert.deepEqual(report.metrics.daily,{'2026-05-09':0,'2026-05-10':37})
    const snapshot={day:range.end,metrics:report.metrics,content:[]}
    const old={day:'2026-05-10',metrics:{daily:{'2026-05-09':111,'2026-05-08':8}}}
    const view=reportRows([snapshot,old],range,provider)
    assert.deepEqual(view.history.points.slice(-4).map(p=>p.value),[8,0,37,null])
    assert.equal(view.points.filter(p=>p.value!==null).length,1)
    assert.deepEqual(view.trendFor('followers'),view.points)
  }
})

test('TikTok sampled video history counts publications once by Cairo day, never lifetime views as historical daily views',()=>{
  const range=observationWindow('7',null,new Date('2026-05-11T12:00:00Z'))
  const content=[
    {id:'a',published:'2026-05-09T22:00:00Z',views:10},
    {id:'b',published:'2026-05-10T07:00:00Z',views:25},
    {id:'c',published:'2026-04-10T07:00:00Z',views:30},
  ]
  const view=reportRows([{day:range.end,metrics:{},content}],range,'tiktok')
  assert.deepEqual(view.history.points.slice(-3).map(p=>p.value),[null,2,null])
  assert.equal(view.points.filter(p=>p.value!==null).length,0)
  assert.equal(reportRows([],range,'tiktok').history,null)
})

test('comments on the own pages are read without the names of their writers',async()=>{
  const {fetchMetaPortfolio}=await import('../modules/meta/graph.ts')
  const asked=[]
  const saved=await fetchMetaPortfolio(graph,{pageId:'123',pageToken:'page',userToken:'user',instagramId:'456'},async url=>{
    const fields=url.searchParams.get('fields')
    asked.push(fields)
    if (url.pathname.endsWith('/published_posts')) return Response.json({data:[{permalink_url:'https://www.facebook.com/123/posts/1',comments:{data:[
      {id:'f1',message:'How much?',created_time:'2026-05-10T07:00:00+0000',from:{id:'9',name:'Invented Writer'}},
      {id:'f2',message:'No writer given',created_time:'2026-05-10T06:00:00+0000'},
      {id:'f3',message:'Our own answer',created_time:'2026-05-10T08:00:00+0000',from:{id:'123'}}]}}]})
    if (url.pathname.endsWith('/media')) return Response.json({data:[{permalink:'https://www.instagram.com/p/a/',comments:{data:[
      {id:'i1',text:'Nice',timestamp:'2026-05-10T07:00:00+0000',username:'invented.writer'},
      {id:'i2',text:'#ours',timestamp:'2026-05-10T07:00:00+0000',user:{id:'456'}},
      {id:'i3',text:'#ours too',timestamp:'2026-05-10T07:00:00+0000',user:'456'}]}}]})
    return Response.json({followers_count:5,media_count:2})
  })
  assert.equal(saved.status,'current')
  assert.deepEqual(saved.facebook,[
    {id:'f1',platform:'Facebook',text:'How much?',at:'2026-05-10T07:00:00.000Z',url:'https://www.facebook.com/123/posts/1'},
    {id:'f2',platform:'Facebook',text:'No writer given',at:'2026-05-10T06:00:00.000Z',url:'https://www.facebook.com/123/posts/1'}])
  assert.deepEqual(saved.instagram,[{id:'i1',platform:'Instagram',text:'Nice',at:'2026-05-10T07:00:00.000Z',url:'https://www.instagram.com/p/a/'}])
  const comments=asked.filter(fields=>fields.includes('comments')).join()
  assert.match(comments,/from\{id\}/)
  assert.doesNotMatch(comments,/name|from(?!\{id\})/)
})

test('Graph transport negotiates Brotli and gzip and caps expanded payloads',async()=>{
  const {decodeGraphBody}=await import('../modules/meta/graph.ts')
  const {brotliCompressSync,gzipSync}=await import('node:zlib')
  const body=Buffer.from(JSON.stringify({data:[]}))
  for (const [encoding,encoded] of [['br',brotliCompressSync(body)],['gzip',gzipSync(body)],['identity',body]]) {
    assert.deepEqual(await decodeGraphBody(encoded,encoding),{data:[]})
  }
  await assert.rejects(decodeGraphBody(gzipSync(Buffer.alloc(3_000_001,32)),'gzip'),{code:'ERR_BUFFER_TOO_LARGE'})
  await assert.rejects(decodeGraphBody(body,'unknown'))
  await readOwnedMeta(graph,'facebook','123','fixture',async(url,{headers})=>{
    assert.equal(headers.get('Accept-Encoding'),'br, gzip')
    return Response.json(url.pathname.endsWith('/123')?{id:'123',followers_count:0}:{data:[]})
  })
})

test('TikTok rejects oversized decoded responses before processing a valid identity',async()=>{
  const oversized=ok({user,padding:'x'.repeat(3_000_000)})
  await assert.rejects(ownedTikTokProfile(token,async()=>oversized),{reason:'unavailable'})
})

test('Meta keeps a working Facebook daily history if optional unique viewer insights are rejected',async()=>{
  const requested=[]
  const report=await readOwnedMeta(graph,'facebook','123','fixture',async url=>{
    if (url.pathname.endsWith('/123')) return Response.json({id:'123',followers_count:5})
    const metric=url.searchParams.get('metric')
    if (!metric || metric==='page_video_views') return Response.json({data:[]})
    requested.push(metric)
    if (metric.includes('page_total_media_view_unique')) return Response.json({error:{code:100}},{status:400})
    return Response.json({data:[{name:metric,values:[{value:0,end_time:'2026-05-10T07:00:00Z'}]}]})
  },Date.parse('2026-05-11T12:00:00Z'))
  assert.deepEqual(requested,['page_media_view,page_total_media_view_unique','page_media_view'])
  assert.equal(report.metrics.uniqueViewers,null)
  assert.equal(report.metrics.views,0)
  assert.deepEqual(report.metrics.daily,{'2026-05-10':0})
  assert.equal(report.partial,true)
})
