import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createContext, runInContext } from 'node:vm'
import { MessageChannel } from 'node:worker_threads'
import test from 'node:test'

const worker = await readFile(new URL('../public/portal-push.js',import.meta.url),'utf8')

function setup({authorized=true,visible=false,ack=false,crm=undefined}={}) {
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
    return {ok:authorized,json:async()=>({active:authorized,crm})}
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

test('a verified staff notification opens only the selected CRM workspace',async()=>{
  const crm='db100000-0000-4000-8000-000000000001'
  const {shown,opened,event}=setup({visible:true,ack:true,crm})
  await event('push')
  assert.equal(shown[0].body,'You have a CRM reminder.')
  await event('notificationclick',{notification:{close(){},data:shown[0].data}})
  await event('notificationclick',{notification:{close(){},data:{crm:'//external.example'}}})
  assert.deepEqual(opened,['https://portal.fixture.test/w/'+crm+'/crm/alerts','https://portal.fixture.test/notifications'])
})
