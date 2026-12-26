'use client'

import { createBrowserClient } from '@supabase/ssr'
import { useEffect, useEffectEvent } from 'react'
import { supabaseConfig } from '@/lib/config'
import type { ApplicationDatabase } from '@/lib/database'

export function useNotificationRealtime(viewer: string | null, refresh: () => void) {
  const onRefresh = useEffectEvent(refresh)
  useEffect(() => {
    const config = supabaseConfig()
    if (!config || !viewer) return
    const db = createBrowserClient<ApplicationDatabase>(config.url,config.key)
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const invalidate = () => {
      if (disposed || timer) return
      timer = setTimeout(() => {
        timer = undefined
        onRefresh()
      }, 150)
    }
    const filter = { schema:'public', table:'portal_notification_wakeups', filter:'viewer=eq.'+viewer }
    const channel = db.channel('notification-wakeups:'+viewer+':'+crypto.randomUUID())
      .on('postgres_changes', {event:'INSERT',...filter}, ({new:row}) => {
        if (row.viewer === viewer) invalidate()
      })
      .on('postgres_changes', {event:'UPDATE',...filter}, ({new:row}) => {
        if (row.viewer === viewer) invalidate()
      })
    // Join only after the signed-in token is loaded. A join without it runs as anon, and Postgres rejects the viewer filter.
    void db.realtime.setAuth().then(() => {
      if (!disposed) channel.subscribe(status => {
        if (status === 'SUBSCRIBED') invalidate()
      })
    })
    return () => {
      disposed = true
      clearTimeout(timer)
      void db.removeChannel(channel)
    }
  },[viewer])
}
