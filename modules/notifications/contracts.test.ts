import assert from 'node:assert/strict'
import test from 'node:test'
import { notificationMessage, type NotificationEvent } from './contracts.ts'

const wid = '3dd34279-7451-4bf9-80fb-04d53061d9f6', client = '7f3ee7fb-1735-437e-800f-93a2b07052ea'
const say = (event:Partial<NotificationEvent>) => notificationMessage({id:'1',when:'2026-12-28T06:00:00Z',workspace:wid,workspaceName:'Agency',
  area:'client',action:'updated',read:false,task:null,invited:false,personal:false,staffView:false,...event})
const day = (name:string,counts:object={}) => ({client:name,posts:0,complaints:0,questions:0,buyers:0,competitors:0,...counts})

test('a complaint names the client once and opens the complaints to review', () => {
  const complaint = say({action:'complaint',record:'Acme',clientId:client,listening:true})
  assert.equal(complaint.heading, 'New complaints about Acme')
  assert.equal(complaint.detail, null)
  assert.equal(complaint.href, '/w/'+wid+'/listening/signals?client='+client+'&flag=waiting')
  assert.equal(say({action:'emergency',record:'Acme',clientId:client,listening:true}).heading, 'Possible emergency about Acme')
})

test('someone without Market Intelligence goes to the client page', () => {
  assert.equal(say({action:'emergency',record:'Acme',clientId:client}).href, '/w/'+wid+'/operations/accounts?account='+client)
})

test('the daily summary shows three clients and counts the rest', () => {
  const {heading,href,lines,detail} = say({area:'signal',action:'summary',eventDay:'2026-12-27',personal:true,summary:[
    day('Acme',{posts:12,complaints:2,questions:3,buyers:2,competitors:4}),day('شركة',{posts:1,complaints:1,questions:1,buyers:1}),day('Beta',{competitors:1}),
    day('Four'),day('Five'),day('Six'),day('Seven')]})
  assert.equal(heading, 'Posts of 27 December')
  assert.equal(href, '/w/'+wid+'/listening/signals')
  assert.equal(detail, null)
  assert.deepEqual(lines, [
    {client:'Acme',text:'12 new posts, 2 complaints, 3 questions, 2 want to buy, 4 from competitors'},
    {client:'شركة',text:'1 new post, 1 complaint, 1 question, 1 wants to buy'},
    {client:'Beta',text:'1 from competitors'},
    {text:'and 4 more clients'},
  ])
  // Who may read none of those posts any more gets no numbers.
  assert.deepEqual(say({area:'signal',action:'summary',eventDay:'2026-12-27',summary:null}).lines, [])
})

test('a late task and a new comment name the task and open it', () => {
  for (const [action,heading] of [['late','Task still open two days after its due date'],['comment','New comment on a task']])
    assert.deepEqual(say({area:'task',action,taskId:client,task:'Call the printer',eventDay:'2026-12-26'}),
      {heading,href:'/w/'+wid+'/operations/tasks?task='+client+'#task-'+client,lines:[],detail:'Call the printer'})
})

test('the new names of the topics do not change the words about one record', () => {
  assert.equal(say({action:'created',record:'Acme'}).heading, 'New client')
  assert.equal(say({action:'updated',record:'Acme'}).heading, 'Client updated')
  assert.equal(say({area:'collection',action:'finished'}).heading, 'Collecting stopped')
  assert.equal(say({area:'collection',action:'completed'}).heading, 'Collection run completed')
})
