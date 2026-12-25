'use client'

import { createBrowserClient } from '@supabase/ssr'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Radio } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { supabaseConfig } from '@/lib/config'
import type { ApplicationDatabase } from '@/lib/database'

type Update = { ids: ReadonlySet<string>; runChanged: boolean }
const empty: Update = { ids: new Set(), runChanged: false }

function useSignalsRealtime(workspace: string, watchSignals: boolean) {
  const [updates, setUpdates] = useState<Record<string, Update>>({})
  useEffect(() => {
    const config = supabaseConfig()
    if (!config) return
    const db = createBrowserClient<ApplicationDatabase>(config.url, config.key)
    const filter = 'workspace_id=eq.' + workspace
    const runChanged = () => setUpdates(current => ({
      ...current, [workspace]: { ids: current[workspace]?.ids ?? empty.ids, runChanged: true },
    }))
    const channel = db.channel('listening:' + workspace + ':' + crypto.randomUUID())
    if (watchSignals) {
      channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'signals', filter }, ({ new: row }) => {
        if (row.workspace_id !== workspace || typeof row.id !== 'string') return
        const id = row.id
        setUpdates(current => {
          const previous = current[workspace] ?? empty
          if (previous.ids.has(id)) return current
          return { ...current, [workspace]: { ...previous, ids: new Set([...previous.ids, id]) } }
        })
      })
    } else {
      channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'sync_runs', filter }, runChanged)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'sync_runs', filter }, runChanged)
    }
    channel.subscribe()
    return () => { void db.removeChannel(channel) }
  }, [workspace,watchSignals])

  const current = updates[workspace] ?? empty
  return {
    newSignals: current.ids.size,
    runChanged: current.runChanged,
    acknowledge: () => setUpdates(previous => ({ ...previous, [workspace]: empty })),
  }
}

export function SignalsLiveBanner({ workspace, destination, refreshWhileCollecting = false }: { workspace: string; destination?: string; refreshWhileCollecting?: boolean }) {
  const { newSignals, runChanged, acknowledge } = useSignalsRealtime(workspace,Boolean(destination))
  const router = useRouter()
  useEffect(() => {
    if (!refreshWhileCollecting) return
    const timer = window.setInterval(() => {
      if (!document.hidden) router.refresh()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [refreshWhileCollecting,router])
  return <div role="status" aria-live="polite">
    {destination && newSignals > 0 ? <Button variant="outline" className="listening-live"
      onClick={() => {
        acknowledge()
        if (window.location.pathname === destination && !window.location.search) router.refresh()
        else router.push(destination)
      }}>
      <Radio size={16} aria-hidden="true"/>{newSignals} new {newSignals === 1 ? 'signal' : 'signals'} collected <span>· View</span>
    </Button> : !destination && runChanged ? <Button variant="outline" className="listening-live"
      onClick={() => { acknowledge(); router.refresh() }}>
      <Radio size={16} aria-hidden="true"/>Refresh collection history
    </Button> : null}
  </div>
}

export function CopySignalSummary({ summary }: { summary: string }) {
  const [status, setStatus] = useState('')
  return <div className="signal-copy">
    <Button variant="outline" size="sm" onClick={async () => {
      try {
        await navigator.clipboard.writeText(summary)
        setStatus('Copied.')
      } catch {
        setStatus('Select the summary to copy it.')
      }
    }}>Copy summary</Button>
    <small role="status">{status}</small>
  </div>
}
