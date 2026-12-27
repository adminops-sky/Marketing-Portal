import assert from 'node:assert/strict'
import test from 'node:test'
import { createNotificationAnnouncement, createNotificationRefresh, createPollPace, inboxRefreshInterval } from './notification-refresh.ts'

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

test('announcements ignore initial, read and stale results and handle bigint event IDs', () => {
  const announcement = createNotificationAnnouncement()
  assert.equal(announcement('999999999999999999'),false)
  assert.equal(announcement(null),false)
  assert.equal(announcement('9007199254740994'),false)
  assert.equal(announcement('1000000000000000000'),true)
  assert.equal(announcement('1000000000000000000'),false)
  const initiallyEmpty = createNotificationAnnouncement()
  assert.equal(initiallyEmpty(null),false)
  assert.equal(initiallyEmpty('4'),true)
})

test('a new event during a badge fetch queues one follow-up read', async () => {
  let complete!: (value: number) => void
  let requests = 0
  const refresh = createNotificationRefresh(() => ++requests === 1
    ? new Promise<number>(resolve => { complete = resolve })
    : Promise.resolve(2))
  const badge = refresh.request('count')
  const wakeup = refresh.request('count',true,true)
  const duplicate = refresh.request('count',true,true)
  await Promise.resolve()
  complete(1)
  assert.deepEqual(await Promise.all([badge,wakeup,duplicate]),[1,2,2])
  assert.equal(requests,2)
})

test('an immediate Strict Mode cleanup skips the cancelled fetch and allows a fresh mount', async () => {
  let loads = 0
  const refresh = createNotificationRefresh(async () => ++loads)
  const stale = refresh.request('count')
  refresh.cancel()
  assert.equal(await stale, undefined)
  assert.equal(await refresh.request('count'), 1)
  assert.equal(refresh.msUntilRetry(), 0)
})

test('polls every minute, and every five minutes while Realtime is connected', () => {
  const pace = createPollPace()
  const minutes = (count: number, connected: boolean) => Array.from({ length: count }, () => pace(connected)).filter(Boolean).length
  assert.equal(minutes(10, false), 10)
  assert.equal(minutes(10, true), 2)
  assert.equal(pace(true), false)
  assert.equal(pace(false), true, 'a lost connection polls at the next minute')
  // The first poll after opening comes early: an event could have arrived before Realtime was ready.
  assert.equal(createPollPace()(true), true)
})
