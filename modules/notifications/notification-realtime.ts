'use client'

import { useEffect, useEffectEvent, useRef } from 'react'
import { browserDatabase } from '@/lib/browser-database'

/** Calls `refresh` when something arrives. The answer tells whether Realtime is connected at this moment. */
export function useNotificationRealtime(viewer: string | null, refresh: () => void) {
  const connected = useRef(false)
  const onRefresh = useEffectEvent(refresh)
  useEffect(() => {
    if (!viewer) return
    let disposed = false
    let joined = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let leave: (() => void) | undefined
    const invalidate = () => {
      if (disposed || timer) return
      timer = setTimeout(() => {
        timer = undefined
        onRefresh()
      }, 150)
    }
    async function join(viewer: string) {
      const db = await browserDatabase()
      if (!db || disposed) return
      const filter = { schema:'public', table:'portal_notification_wakeups', filter:'viewer=eq.'+viewer }
      const channel = db.channel('notification-wakeups:'+viewer+':'+crypto.randomUUID())
        .on('postgres_changes', {event:'INSERT',...filter}, ({new:row}) => {
          if (row.viewer === viewer) invalidate()
        })
        .on('postgres_changes', {event:'UPDATE',...filter}, ({new:row}) => {
          if (row.viewer === viewer) invalidate()
        })
      leave = () => { void db.removeChannel(channel) }
      // Join only after the signed-in token is loaded. A join without it runs as anon, and Postgres rejects the viewer filter.
      await db.realtime.setAuth()
      if (!disposed) channel.subscribe(status => {
        connected.current = status === 'SUBSCRIBED'
        if (!connected.current) return
        // The page has just read its own state, so only a later reconnection can have missed something.
        if (joined) invalidate()
        joined = true
      })
    }
    // Without Realtime the inbox still polls.
    join(viewer).catch(() => {})
    return () => {
      disposed = true
      connected.current = false
      clearTimeout(timer)
      leave?.()
    }
  },[viewer])
  return connected
}
