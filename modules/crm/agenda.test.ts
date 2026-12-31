import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextAction, schedule } from './agenda.ts'
import { deadlines, type Config, type Lead } from './journey.ts'

const now = Date.parse('2027-01-31T23:30:00Z')
const due = '2027-01-31T23:00:00Z'
const lead = {
  id:'a',tasks:[
    {id:'one',kind:'meeting',state:'scheduled',due,ends:'2027-02-01T00:00:00Z'},
    {id:'two',kind:'meeting',state:'scheduled',due,ends:'2027-01-31T23:15:00Z'},
    {id:'three',kind:'meeting',state:'held',due},
    {id:'four',kind:'meeting',state:'no-show',due},
    {id:'five',kind:'meeting',state:'cancelled',due},
    {id:'six',kind:'followup',state:'scheduled',due},
  ],
} as Lead

test('workspace midnight, overlapping meetings and independent contact timers',()=>{
  const list=schedule([{lead,due:{attempt:now,contact:now+1000}}],now,'Africa/Cairo')
  assert.equal(list.length,6)
  assert.ok(list.every(e=>e.day==='2027-02-01'))
  assert.deepEqual(list.map(e=>e.label),['Meeting','Confirm attendance','Feedback due','Follow-up','First attempt','Successful contact'])
  assert.equal(list[0].late,false)
  assert.equal(list[1].late,true)
  assert.equal(list[3].late,true)
  assert.equal(schedule([{lead:{...lead,closed:'won'},due:{attempt:now,contact:now}}],now,'UTC').some(e=>!e.task),false)
})

test('only a lead with a number has to be called in time',()=>{
  const config={attemptMinutes:15,contactMinutes:60} as Config, start=Date.parse(due)
  const timers=(contact?:Partial<Lead['contact']>)=>deadlines({owner_id:'a',assigned_at:due,contact} as Lead,config)
  const called={attempt:start+15*60000,contact:start+60*60000}
  assert.deepEqual(timers({phone:'+201000000001'}),called)
  assert.deepEqual(timers({hidden:'+20•••01'}),called)
  assert.deepEqual(timers(),called,'who may not see contacts reads nothing about the number')
  assert.deepEqual(timers({name:'Cafe',phone:''}),{attempt:null,contact:null})
  assert.deepEqual(deadlines({owner_id:'a',assigned_at:due,connected:due} as Lead,config),{attempt:null,contact:null},'after an answer of the customer nobody is late')
})

test('the next action takes its label and its time from the same event',()=>{
  const none={attempt:null as number|null,contact:null as number|null}
  const meeting=(id:string,at:string,state='scheduled')=>({id,kind:'meeting',state,due:at}) as Lead['tasks'][number]
  const later='2027-02-03T09:00:00Z', earlier='2027-01-30T09:00:00Z'
  const act=(changes:Partial<Lead>,timers=none)=>nextAction({id:'a',tasks:[],...changes} as unknown as Lead,timers,now,'New')
  // Feedback is owed for the past visit. The earlier code showed that label with the time of another event.
  assert.deepEqual(act({tasks:[meeting('b',later),meeting('a',earlier,'held')]},{attempt:null,contact:now+1}),
    {label:'Feedback due',dueAt:Date.parse(earlier)})
  assert.deepEqual(act({tasks:[meeting('b',later),meeting('a',earlier)]}),{label:'Confirm attendance',dueAt:Date.parse(earlier)})
  assert.deepEqual(act({tasks:[meeting('b',later)]},{attempt:now+1,contact:now+2}),{label:'First attempt',dueAt:now+1})
  assert.deepEqual(act({pending:true},{attempt:null,contact:now+2}),{label:'Successful contact',dueAt:now+2})
  assert.deepEqual(act({review:'pending'},{attempt:now,contact:now}),{label:'Qualification review',dueAt:null})
  assert.deepEqual(act({closed:'won'},{attempt:now,contact:now}),{label:'Won',dueAt:null})
  assert.deepEqual(act({}),{label:'New',dueAt:null})
})
