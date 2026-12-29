import assert from 'node:assert/strict'
import test from 'node:test'
import { clientDetails, healthLevel, healthText, onlyChanged, savedAnswers, type ClientRecord, type HealthRule } from './clients.ts'

test('one serious rule makes a client at risk, any other rule puts it on watch', () => {
  assert.equal(healthLevel([{rule:'late',at:'2026-12-27'},{rule:'contract',at:'2027-01-05'}]), 'risk')
  assert.equal(healthLevel([{rule:'quiet',at:'2026-12-01T10:00:00Z'}]), 'watch')
  // A new complaint is a warning. One that waits too long and any possible emergency are serious.
  assert.equal(healthLevel([{rule:'complaint',at:'2026-12-28T10:00:00Z'}]), 'watch')
  assert.equal(healthLevel([{rule:'waiting',at:'2026-12-25T10:00:00Z'}]), 'risk')
  assert.equal(healthLevel([{rule:'emergency',at:'2026-12-28T10:00:00Z'},{rule:'complaint',at:'2026-12-28T10:00:00Z'}]), 'risk')
  assert.equal(healthLevel([]), 'good')
  // Paused, ended and internal clients have no health.
  assert.equal(healthLevel(null), null)
})

test('a reason names the rule and a date', () => {
  const say = (rule:HealthRule) => healthText(rule,'2026-12-28')
  assert.equal(say({rule:'overdue',at:'2026-12-20'}), 'A task is 8 days late')
  assert.equal(say({rule:'late',at:'2026-12-27'}), 'A task is 1 day late')
  assert.equal(say({rule:'contract',at:'2027-01-05'}), 'The contract ends 5 Jan 2027')
  assert.equal(say({rule:'contract',at:'2026-12-28'}), 'The contract ends today')
  assert.equal(say({rule:'contract',at:'2026-12-01'}), 'The contract ended 1 Dec 2026')
  assert.equal(say({rule:'leads'}), 'Far fewer new leads than in the 30 days before')
  // Late in the evening in UTC it is already the next day in Cairo.
  assert.equal(say({rule:'quiet',at:'2026-12-01T23:30:00Z'}), 'No finished work since 2 Dec 2026')
  assert.equal(say({rule:'waiting',at:'2026-12-24T23:30:00Z'}), 'Complaint not reviewed since 25 Dec 2026')
  assert.equal(say({rule:'emergency',at:'2026-12-28T10:00:00Z'}), 'Possible emergency, not reviewed since 28 Dec 2026')
  assert.equal(say({rule:'complaint',at:'2026-12-28T10:00:00Z'}), 'New complaint, not reviewed yet')
})

test('the edit form sends only what differs from the saved client', () => {
  const record = {id:'1',version:4,name:'Acme',group:'ext',groupName:'External',status:'active',manager:null,contractStart:null,contractEnd:'2027-01-01',notes:'',market:'Flats in Alexandria',
    contacts:[{job:'',name:'Heba',email:'',phone:''}],teams:[{id:'1',name:'East',leads:true}],fee:{amount:5,currency:'EGP'},canManage:true,allTeams:null,tasks:{open:1,late:0}} as unknown as ClientRecord
  const saved = savedAnswers(clientDetails(record))
  assert.deepEqual(onlyChanged({...saved},saved), {})
  // The same contact person with the keys in another order is no change.
  assert.deepEqual(onlyChanged({contacts:[{name:'Heba',job:'',email:'',phone:''}]},saved), {})
  const change = {contractEnd:'',market:'',fee:null,teams:[{id:'1',leads:false}]}
  assert.deepEqual(onlyChanged({name:'Acme',...change},saved), change)
  // Someone without Market Intelligence gets no market description and sends none.
  assert.equal(savedAnswers(clientDetails({...record,market:null})).market, '')
})

test('the form gets only its own fields, and no sign of a fee that a person may not read', () => {
  assert.deepEqual(Object.keys(clientDetails({id:'1',notes:'',tasks:{open:1,late:0},files:2} as unknown as ClientRecord)), ['id','notes'])
})
