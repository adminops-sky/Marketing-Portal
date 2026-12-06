import assert from 'node:assert/strict'
import test from 'node:test'
import { createNotificationRefresh, inboxRefreshInterval } from './notification-refresh.ts'

test('coalesces duplicate refreshes and queues a single inbox fetch when the badge is in flight', async () => {
  const requests: string[] = []
  let completeBadge!: (value: string) => void
  const refresh = createNotificationRefresh((mode) => {
    requests.push(mode)
    return mode === 'count'
      ? new Promise<string>(resolve => { completeBadge = resolve })
      : Promise.resolve('inbox')
  })
  const badge = refresh.request('count')
  const duplicate = refresh.request('count')
  const inbox = refresh.request('inbox')
  const secondInbox = refresh.request('inbox')
  await Promise.resolve()
  assert.deepEqual(requests, ['count'])
  completeBadge('badge')
  assert.deepEqual(await Promise.all([badge, duplicate, inbox, secondInbox]), ['badge', 'badge', 'inbox', 'inbox'])
  assert.deepEqual(requests, ['count', 'inbox'])
})

test('backs off repeated failures, resets after success and allows a manual retry', async () => {
  let currentTime = 0
  let attempts = 0
  const refresh = createNotificationRefresh(() => {
    attempts++
    return attempts < 3 ? Promise.reject(new Error('Offline')) : Promise.resolve(attempts)
  }, () => currentTime)

  await assert.rejects(refresh.request('count'), /Offline/)
  assert.equal(refresh.msUntilRetry(), inboxRefreshInterval * 2)
  currentTime += inboxRefreshInterval
  assert.equal(await refresh.request('count'), undefined)
  await assert.rejects(refresh.request('count', true), /Offline/)
  assert.equal(refresh.msUntilRetry(), inboxRefreshInterval * 4)
  assert.equal(await refresh.request('count', true), 3)
  assert.equal(refresh.msUntilRetry(), 0)
})

test('a canceled read cannot overwrite a mark-read update or launch a queued read', async () => {
  let signal!: AbortSignal
  let complete!: (value: number) => void
  let requests = 0
  const refresh = createNotificationRefresh((_mode, incomingSignal) => {
    requests++
    signal = incomingSignal
    return new Promise<number>(resolve => { complete = resolve })
  })
  const badge = refresh.request('count')
  const queued = refresh.request('inbox')
  await Promise.resolve()
  refresh.cancel()
  assert.equal(signal.aborted, true)
  complete(12)
  assert.deepEqual(await Promise.all([badge, queued]), [undefined, undefined])
  assert.equal(requests, 1)
})
