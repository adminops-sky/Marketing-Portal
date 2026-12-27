import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createContext, runInContext } from 'node:vm'
import { MessageChannel } from 'node:worker_threads'
import test from 'node:test'

const worker = await readFile(new URL('../public/portal-push.js',import.meta.url),'utf8')

function setup({authorized=true,visible=false,ack=false}={}) {
  const handlers = new Map()
  const shown = []
  const opened = []
  const refreshed = []
  const self = {
    location:{origin:'https://portal.fixture.test'},
    addEventListener:(name,handler)=>handlers.set(name,handler),
    registration:{
      pushManager:{getSubscription:async()=>({endpoint:'https://web.push.apple.com/device'})},
      showNotification:async(title,options)=>shown.push({title,...options}),
    },
    clients:{
      matchAll:async()=>visible ? [{
        visibilityState:'visible',url:'https://portal.fixture.test/platform',
        postMessage(message,ports) {
          refreshed.push(message)
          if (ack) ports[0].postMessage(true)
          ports[0].close()
        },
      }] : [],
      openWindow:async url=>opened.push(url),
    },
  }
  const fetch = async (url,request) => {
    assert.equal(url,'/api/notifications/device')
    assert.equal(request.credentials,'same-origin')
    assert.equal(JSON.parse(request.body).operation,'lookup')
    return {ok:authorized,json:async()=>({active:authorized})}
  }
  runInContext(worker,createContext({self,URL,fetch,MessageChannel,setTimeout,clearTimeout}))
  async function event(name,data={}) {
    let work
    handlers.get(name)({...data,waitUntil:promise=>{work=promise}})
    await work
  }
  return {shown,opened,refreshed,event}
}

test('push rechecks the active browser account and never displays a signed-out message',async()=>{
  const {shown,event}=setup({authorized:false})
  await event('push')
  assert.equal(shown.length,0)
})

test('a foreground inbox handles a wakeup in place of a system notification',async()=>{
  const {shown,refreshed,event}=setup({visible:true,ack:true})
  await event('push')
  assert.deepEqual(refreshed,['portal-notifications-changed'])
  assert.equal(shown.length,0)
})

test('visible pages without an inbox get a generic alert and clicks use only the portal inbox',async()=>{
  const {shown,opened,event}=setup({visible:true})
  await event('push',{data:{text:()=>{throw new Error('External content must never be read')}}})
  assert.deepEqual(shown,[{title:'Marketing Portal',body:'You have a new notification.',icon:'/logo-email.png',tag:'portal-inbox'}])
  let closed = false
  await event('notificationclick',{notification:{close:()=>{closed=true},data:{url:'https://untrusted.fixture.test'}}})
  assert.deepEqual(opened,['https://portal.fixture.test/notifications'])
  assert.equal(closed,true)
})
