import assert from 'node:assert/strict'
import test from 'node:test'
import { recentInvitationRows, invitationRowKey } from '../modules/workspace/staff-invitation.ts'

test('two distinct invitations can share an email and event time while a repeated joined row appears once', () => {
  const first = { invitation_id:'first', workspace_id:'one', email:'teammate@fixture.test', updated_at:'2026-12-01', status:'pending' }
  const second = { ...first, invitation_id:'second' }
  assert.deepEqual(recentInvitationRows([first,second,first]).map(invitationRowKey),['first','second'])
  assert.deepEqual(recentInvitationRows([second,first]).map(invitationRowKey),['second','first'])
})

test('revoked invitations leave recent lists, and legacy rows stay distinguishable across workspaces', () => {
  const previous = { workspace_id:'one', email:'teammate@fixture.test', status:'pending' }
  const another = { ...previous, workspace_id:'two' }
  const revoked = { ...previous, invitation_id:'revoked', status:'cancelled' }
  assert.deepEqual(recentInvitationRows([previous,revoked,another]).map(invitationRowKey),[
    'legacy:one:teammate@fixture.test','legacy:two:teammate@fixture.test',
  ])
})
