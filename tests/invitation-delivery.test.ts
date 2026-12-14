import assert from 'node:assert/strict'
import test from 'node:test'
import { invitationDeliveryResult, inviteCreationError } from '../modules/workspace/staff-invitation.ts'

test('provider acceptance, rate limits and transport failures remain separate from invitation state', () => {
  assert.equal(invitationDeliveryResult(null), 'accepted')
  assert.equal(invitationDeliveryResult({ status:429 }), 'rate_limited')
  assert.equal(invitationDeliveryResult({ code:'over_email_send_rate_limit' }), 'rate_limited')
  assert.equal(invitationDeliveryResult({ status:0 }), 'failed')
  assert.equal(invitationDeliveryResult({ status:503 }), 'failed')
})


test('legacy Super Admin link denial offers an explicit email choice without implying acceptance',()=>{
  assert.match(inviteCreationError('42501',true),/may require email delivery/)
  assert.match(inviteCreationError('42501',false),/current access/)
  assert.match(inviteCreationError('PGRST202',false),/database update/)
})
