export const inboxRefreshInterval = 60_000

/** Asked once a minute: is it time to poll? Realtime brings changes by itself, so a connected tab polls every fifth minute.
    The first poll always runs, because something may have arrived before Realtime was ready. */
export function createPollPace() {
  let waited = 4
  return (connected: boolean) => {
    if (connected && ++waited < 5) return false
    waited = 0
    return true
  }
}

type RefreshMode = 'count' | 'inbox'

export function createNotificationRefresh<T>(
  load: (mode: RefreshMode, signal: AbortSignal) => Promise<T>,
  now = Date.now,
) {
  let failures = 0
  let retryAt = 0
  let generation = 0
  let active: { mode: RefreshMode; controller: AbortController; result: Promise<T | undefined> } | undefined

  const msUntilRetry = () => Math.max(0, retryAt - now())

  async function request(mode: RefreshMode, force = false, afterActive = false): Promise<T | undefined> {
    if (active) {
      if (!afterActive && (active.mode === 'inbox' || mode === 'count')) return active.result
      const currentGeneration = generation
      await active.result.catch(() => undefined)
      return currentGeneration === generation ? request(mode, force) : undefined
    }
    if (!force && msUntilRetry()) return undefined

    const controller = new AbortController()
    const result = Promise.resolve().then(() => controller.signal.aborted ? undefined : load(mode, controller.signal)).then(value => {
      if (controller.signal.aborted) return undefined
      failures = 0
      retryAt = 0
      return value
    }).catch(error => {
      if (controller.signal.aborted) return undefined
      failures++
      retryAt = now() + inboxRefreshInterval * Math.min(2 ** failures, 8)
      throw error
    }).finally(() => {
      if (active?.controller === controller) active = undefined
    })
    active = { mode, controller, result }
    return result
  }

  return {
    request,
    msUntilRetry,
    cancel() {
      generation++
      active?.controller.abort()
      active = undefined
    },
  }
}

export function createNotificationAnnouncement() {
  let highest: bigint | undefined
  return (latest: string | null) => {
    const next = latest === null ? 0n : BigInt(latest)
    const announce = highest !== undefined && next > highest
    if (highest === undefined || next > highest) highest = next
    return announce
  }
}
