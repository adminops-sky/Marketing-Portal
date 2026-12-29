import assert from 'node:assert/strict'
import test from 'node:test'
import { invitationNextStep } from '../modules/workspace/staff-invitation.ts'

test('an unverified visitor gets the same invitation choices without a recipient lookup', () => {
  assert.equal(invitationNextStep(null,{ hasCode:true,recipient:null }), 'identify')
  assert.equal(invitationNextStep(null,{ hasCode:false,recipient:null }), 'identify')
})

test('verified invitees resume password setup, while ordinary signed-in users keep their password', () => {
  assert.equal(invitationNextStep('pending',{ hasCode:true,recipient:{ needsPassword:true } }), 'password')
  assert.equal(invitationNextStep('approved',{ hasCode:true,recipient:{ needsPassword:false } }), 'accept')
  assert.equal(invitationNextStep('password-required',{ hasCode:true,recipient:{ needsPassword:undefined } }), 'password')
})

test('a wrong account or unusable invitation cannot be accepted, but password setup still comes first', () => {
  assert.equal(invitationNextStep('approved',{ hasCode:true,recipient:null }), 'unavailable')
  assert.equal(invitationNextStep('password-required',{ hasCode:true,recipient:null }), 'password')
  assert.equal(invitationNextStep('unavailable',{ hasCode:true,recipient:{ needsPassword:true } }), 'unavailable')
  assert.equal(invitationNextStep('approved',{ hasCode:false,recipient:null }), 'accept')
})
