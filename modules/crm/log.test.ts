import test from 'node:test'
import assert from 'node:assert/strict'
import { clientChange, logCommand, quickTime, quickTimes } from './log.ts'

const zone='Africa/Cairo'
const at=(text:string)=>Date.parse(text)

test('quick times give the workspace wall clock, and whole days start at 10:00',()=>{
  const now=at('2026-12-27T21:50:00Z') // 23:50 in Cairo
  assert.deepEqual(quickTimes.map(name=>quickTime(name,now,zone)),
    ['2026-12-28T00:05','2026-12-28T00:50','2026-12-28T02:50','2026-12-28T10:00','2026-12-30T10:00','2027-01-03T10:00'])
  // Late evening in Cairo is already the next day further east.
  assert.equal(quickTime('Tomorrow',now,'Asia/Dubai'),'2026-12-29T10:00')
  // Clocks go forward in the night of 23 April 2026, and the choice still means 10:00.
  assert.equal(quickTime('Tomorrow',at('2026-04-23T12:00:00Z'),zone),'2026-04-24T10:00')
})

test('the history names a new client and says when it was taken away',()=>{
  assert.equal(clientChange('Palm Clinics'),'Client: Palm Clinics')
  assert.equal(clientChange(''),'Client removed')
})

test('one activity form becomes one command',()=>{
  const lead={id:'L',contact:{name:'A',phone:'+20100',optOut:false}}
  const send=(data:Record<string,string>)=>logCommand(data,lead)
  assert.deepEqual(send({kind:'call',outcome:'No answer',note:'',stage:'no-answer',due:'2026-12-28T10:00',finish:'on'}),
    {kind:'call',id:'L',outcome:'No answer',note:'',stage:'no-answer',due:'2026-12-28T10:00',finish:true})
  assert.deepEqual(send({kind:'call',outcome:'Connected',note:'Talked',stage:'',due:''}),{kind:'call',id:'L',outcome:'Connected',note:'Talked'})
  // A note with a time is a follow-up, and a note with a stage is a move.
  assert.deepEqual(send({kind:'note',note:'Plan',stage:'working',due:'2026-12-28T10:00'}),{kind:'followup',id:'L',note:'Plan',stage:'working',due:'2026-12-28T10:00'})
  assert.deepEqual(send({kind:'note',note:'Plan',stage:'working',due:''}),{kind:'move',id:'L',note:'Plan',stage:'working'})
  assert.deepEqual(send({kind:'note',note:'Plan',stage:'',due:'',finish:'on'}),{kind:'note',id:'L',note:'Plan',finish:true})
  // WhatsApp names the number it was sent to, and a time is its next step.
  assert.deepEqual(send({kind:'whatsapp',outcome:'Sent',note:'',stage:'',due:'2026-12-28T10:00'}),
    {kind:'whatsapp',id:'L',outcome:'Sent',note:'',due:'2026-12-28T10:00',next:'Follow-up',phone:'+20100'})
  assert.deepEqual(send({kind:'whatsapp',outcome:'Sent',note:'',stage:'',due:'',next:'Await reply'}),
    {kind:'whatsapp',id:'L',outcome:'Sent',note:'',next:'Await reply',phone:'+20100'})
  assert.deepEqual(send({kind:'meeting',note:'',stage:'meeting',due:'2026-12-28T10:00',ends:'2026-12-28T11:00',mode:'online'}),
    {kind:'meeting',id:'L',note:'',stage:'meeting',due:'2026-12-28T10:00',ends:'2026-12-28T11:00',mode:'online'})
})
