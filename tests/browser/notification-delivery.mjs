import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { platformEmail,password,secondEmail,secondUserId,userId,workspace } from './supabase-fixture.mjs'

const origin = new URL(process.env.PORTAL_TEST_URL ?? 'http://localhost:3216')
assert.equal(origin.hostname,'localhost','Use a loopback test server.')
const playwright = process.env.PLAYWRIGHT_MODULE
const { chromium } = await import(playwright ? pathToFileURL(resolve(playwright)).href : 'playwright')
const endpoint = 'https://web.push.apple.com/browser-device-fixture'

async function login(page,account) {
  await page.goto(new URL('/login',origin).href)
  await page.getByLabel('Email').fill(account)
  await page.getByLabel('Password',{exact:true}).fill(password)
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await page.waitForURL(url=>url.pathname==='/w/'+workspace)
  await page.goto(new URL('/platform',origin).href)
}

function postgresRealtime(page) {
  const channels = new Map()
  return {
    channels,
    route:page.routeWebSocket('**/realtime/v1/websocket*',socket=>{
      socket.onMessage(raw=>{
        const [join,ref,topic,event,payload] = JSON.parse(String(raw))
        if (event==='phx_join') {
          const bindings = payload.config.postgres_changes.map((binding,index)=>({...binding,id:index+1}))
          channels.set(topic,{socket,join,bindings,token:payload.access_token})
          socket.send(JSON.stringify([join,ref,topic,'phx_reply',{status:'ok',response:{postgres_changes:bindings}}]))
        } else if (event==='heartbeat' || event==='phx_leave') {
          if (event==='phx_leave') channels.delete(topic)
          socket.send(JSON.stringify([join,ref,topic,'phx_reply',{status:'ok',response:{}}]))
        }
      })
      socket.onClose(()=>{
        for (const [topic,channel] of channels) if (channel.socket===socket) channels.delete(topic)
      })
    }),
    disconnect(viewer) {
      const channel = [...channels.values()].find(entry=>entry.bindings.some(binding=>binding.filter==='viewer=eq.'+viewer))
      channel.socket.close({code:1012,reason:'Synthetic Realtime restart'})
    },
    wake(viewer,dataViewer=viewer) {
      const [topic,channel] = [...channels].find(([,entry])=>entry.bindings.some(binding=>binding.filter==='viewer=eq.'+viewer))
      channel.socket.send(JSON.stringify([channel.join,null,topic,'postgres_changes',{ids:[2],data:{
        schema:'public',table:'portal_notification_wakeups',type:'UPDATE',commit_timestamp:new Date().toISOString(),errors:null,
        columns:[{name:'viewer',type:'uuid'}],record:{viewer:dataViewer},
      }}]))
    },
  }
}

test('an expired badge session clears the bell and stops refreshing',async()=>{
  const browser=await chromium.launch({channel:'chromium'})
  try {
    const page=await browser.newPage({viewport:{width:375,height:760}})
    let requests=0
    await page.route('**/api/notifications?view=*',route=>{
      requests++
      return route.fulfill({status:204})
    })
    const expired=page.waitForResponse(response=>response.url().includes('/api/notifications?view=count') && response.status()===204)
    await login(page,platformEmail)
    await expired
    await page.getByRole('button',{name:'Notifications',exact:true}).click()
    await page.getByText('Your session ended.').waitFor()
    const before=requests
    await page.evaluate(()=>window.dispatchEvent(new Event('portal-notifications-changed')))
    assert.equal(requests,before)
  } finally {await browser.close()}
})

test('a slow inbox offers Retry and never leaves an unhandled rejection',async()=>{
  const browser=await chromium.launch({channel:'chromium'})
  try {
    const page=await browser.newPage({viewport:{width:1280,height:760}})
    // Extensions that wrap fetch chain on the request without a catch.
    await page.addInitScript(()=>{
      const request=window.fetch
      window.unhandled=[]
      window.fetch=(...args)=>{
        const response=request(...args)
        void response.then(()=>{})
        return response
      }
      window.addEventListener('unhandledrejection',event=>window.unhandled.push(String(event.reason)))
    })
    let slow=true
    await page.route('**/api/notifications?view=*',route=>{
      if (slow && route.request().url().includes('view=bell')) return
      return route.fulfill({json:{unread:0,latestUnread:null,items:[],next:null}})
    })
    await login(page,platformEmail)
    await page.getByRole('button',{name:'Notifications',exact:true}).click()
    await page.getByText('Notifications took too long to load.').waitFor({timeout:20000})
    assert.deepEqual(await page.evaluate(()=>window.unhandled),[])
    slow=false
    await page.getByRole('button',{name:'Retry',exact:true}).click()
    await page.getByText('No notifications in the last 30 days.').waitFor()
  } finally {await browser.close()}
})

test('platform header renders once, refreshes on personal Realtime, deduplicates, and switches accounts',async()=>{
  const browser = await chromium.launch({channel:'chromium'})
  try {
    const page = await browser.newPage({viewport:{width:375,height:760}})
    const consoleErrors = []
    page.on('console',message=>{if (message.type()==='error') consoleErrors.push(message.text())})
    const realtime = postgresRealtime(page)
    await realtime.route
    let unread = 0
    let latest = null
    let requests = 0
    await page.route('**/api/notifications?view=*',route=>{
      requests++
      return route.fulfill({json:{unread,latestUnread:latest,items:[],next:null}})
    })
    await login(page,platformEmail)
    const search = page.getByRole('button',{name:'Search',exact:true})
    const bell = page.getByRole('button',{name:'Notifications',exact:true})
    assert.equal(await search.count(),1)
    await bell.waitFor()
    await page.waitForFunction(()=>performance.getEntriesByType('resource').some(entry=>entry.name.includes('/api/notifications?view=count')))
    const personal=()=>[...realtime.channels.values()].filter(entry=>entry.bindings.some(binding=>binding.filter==='viewer=eq.'+userId))
    for (let n=0;n<50 && !personal().length;n++) await new Promise(resolve=>setTimeout(resolve,100))
    await new Promise(resolve=>setTimeout(resolve,300))
    assert.equal(personal().length,1)
    const {role}=JSON.parse(Buffer.from(personal()[0].token?.split('.')[1] ?? 'e30','base64url'))
    assert.equal(role,'authenticated','the first join must carry the signed-in token, or Postgres rejects the filter')
    const before=requests
    realtime.wake(userId,secondUserId)
    await new Promise(resolve=>setTimeout(resolve,250))
    assert.equal(requests,before,'foreign invalidation must not reload this inbox')
    unread=1
    latest='41'
    realtime.wake(userId)
    await page.getByRole('button',{name:'Notifications, 1 unread'}).waitFor()
    await page.getByText('New notification',{exact:true}).waitFor()
    await page.evaluate(()=>window.dispatchEvent(new Event('portal-notifications-changed')))
    assert.equal(await page.getByText('New notification',{exact:true}).count(),1)
    await page.getByRole('button',{name:'Notifications, 1 unread'}).click()
    await page.getByText('No notifications in the last 30 days.').waitFor()
    assert.equal(personal().length,1,'opening the bell must keep the existing subscription')
    await page.keyboard.press('Escape')
    unread=2
    latest='42'
    realtime.disconnect(userId)
    await page.getByRole('button',{name:'Notifications, 2 unread'}).waitFor({timeout:12000})
    assert.equal(personal().length,1,'reconnect must restore exactly one personal subscription')
    await page.getByRole('button',{name:/^Account menu/}).click()
    await page.getByRole('menuitem',{name:'Sign out',exact:true}).click()
    await page.waitForURL(url=>url.pathname==='/login')
    unread=0
    latest=null
    await login(page,secondEmail)
    await bell.waitFor()
    assert.equal(personal().length,0)
    await page.waitForFunction(()=>performance.getEntriesByType('resource').some(entry=>entry.name.includes('/api/notifications?view=count')))
    // The database client loads after the page, so the subscription follows a moment later.
    const second=()=>[...realtime.channels.values()].filter(entry=>entry.bindings.some(binding=>binding.filter==='viewer=eq.'+secondUserId)).length
    for (let n=0;n<50 && !second();n++) await new Promise(resolve=>setTimeout(resolve,100))
    assert.equal(second(),1)
    assert.equal(await page.getByText('New notification',{exact:true}).count(),0)
    assert.ok(!consoleErrors.some(text=>/same key|unique ['"]key['"]/i.test(text)),consoleErrors.join('\n'))
  } finally { await browser.close() }
})

test('push controls are usable on narrow screens and remain independent of denied permission',async()=>{
  const browser = await chromium.launch({channel:'chromium'})
  try {
    const page = await browser.newPage({viewport:{width:320,height:740},colorScheme:'dark'})
    await page.addInitScript(()=>Object.defineProperty(Notification,'permission',{configurable:true,value:'denied'}))
    await login(page,platformEmail)
    await page.goto(new URL('/notifications',origin).href)
    await page.getByRole('button',{name:'Preferences'}).click()
    await page.getByText('Push notifications are blocked in this browser.',{exact:false}).waitFor()
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth))
    await page.keyboard.press('Escape')
    await page.getByRole('heading',{name:'Notifications',exact:true}).waitFor()

    const call=async (viewer,operation)=>{
      const response=await page.request.post(new URL('/api/notifications/device',origin).href,{
        headers:{Origin:'http://localhost:3000'},data:{viewer,operation,endpoint},
      })
      return [response.status(),response.ok() ? (await response.json()).active : null]
    }
    assert.deepEqual(await call(secondUserId,'bind'),[403,null])
    assert.deepEqual(await call(userId,'bind'),[200,true])
    assert.deepEqual(await call(undefined,'lookup'),[200,true])
    assert.deepEqual(await call(userId,'remove'),[200,true])
    assert.deepEqual(await call(undefined,'lookup'),[200,false])

    const unsupported = await browser.newPage()
    await unsupported.addInitScript(()=>Reflect.deleteProperty(window,'PushManager'))
    await login(unsupported,platformEmail)
    await unsupported.goto(new URL('/notifications',origin).href)
    await unsupported.getByRole('button',{name:'Preferences'}).click()
    await unsupported.getByText('This browser does not support push notifications.').waitFor()
    await unsupported.keyboard.press('Escape')
    await unsupported.getByRole('heading',{name:'Notifications',exact:true}).waitFor()
  } finally { await browser.close() }
})

test('scheduled worker rejects missing authorization and returns only aggregate job counts',async()=>{
  const worker=new URL('/api/internal/delivery',origin)
  for (const authorization of ['', 'Bearer wrong-fixture-key']) {
    const response=await fetch(worker,{method:'POST',headers:{Authorization:authorization}})
    assert.equal(response.status,401)
    assert.match(response.headers.get('cache-control') ?? '',/no-store/)
  }
  const secret=process.env.PORTAL_TEST_CRON_SECRET
  assert.ok(secret,'This test requires the configured local worker and an empty queue fixture.')
  const response=await fetch(worker,{method:'POST',headers:{Authorization:'Bearer '+secret}})
  assert.equal(response.status,200)
  assert.deepEqual(await response.json(),{invitations:0,notifications:0})
})
