import assert from 'node:assert/strict'
import test from 'node:test'
import { invitationDeliveryResult } from '../modules/workspace/staff-invitation.ts'

test('provider acceptance, rate limits and transport failures remain separate from invitation state', () => {
  assert.equal(invitationDeliveryResult(null), 'accepted')
  assert.equal(invitationDeliveryResult({ status:429 }), 'rate_limited')
  assert.equal(invitationDeliveryResult({ code:'over_email_send_rate_limit' }), 'rate_limited')
  assert.equal(invitationDeliveryResult({ status:0 }), 'failed')
  assert.equal(invitationDeliveryResult({ status:503 }), 'failed')
})
