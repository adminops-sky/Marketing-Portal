'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useEffectEvent, useState } from 'react'
import { Radio } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { browserDatabase } from '@/lib/browser-database'
import { refreshPage } from '@/modules/workspace/page-refresh'

type Update = { ids: ReadonlySet<string>; runChanged: boolean }
const empty: Update = { ids: new Set(), runChanged: false }

function useSignalsRealtime(workspace: string, watchSignals: boolean, competitors?: readonly string[]) {
  const [updates, setUpdates] = useState<Record<string, Update>>({})
  const ofCompetitor = useEffectEvent((source: string) => competitors?.includes(source))
  useEffect(() => {
    let disposed = false
    let leave: (() => void) | undefined
    const filter = 'workspace_id=eq.' + workspace
    const runChanged = () => setUpdates(current => ({
      ...current, [workspace]: { ids: current[workspace]?.ids ?? empty.ids, runChanged: true },
    }))
    async function join() {
      const db = await browserDatabase()
      if (!db || disposed) return
      const channel = db.channel('listening:' + workspace + ':' + crypto.randomUUID())
      if (watchSignals) {
        channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'signals', filter }, ({ new: row }) => {
          if (row.workspace_id !== workspace || typeof row.id !== 'string' || ofCompetitor(row.source_id)) return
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
      leave = () => { void db.removeChannel(channel) }
    }
    // Without Realtime the lists still load. They only stop announcing news.
    join().catch(() => {})
    return () => {
      disposed = true
      leave?.()
    }
  }, [workspace,watchSignals])

  const current = updates[workspace] ?? empty
  return {
    newSignals: current.ids.size,
    runChanged: current.runChanged,
    acknowledge: () => setUpdates(previous => ({ ...previous, [workspace]: empty })),
  }
}

/** `competitors` are the sources whose posts are not announced. */
export function SignalsLiveBanner({ workspace, destination, competitors, refreshWhileCollecting = false }: { workspace: string; destination?: string; competitors?: readonly string[]; refreshWhileCollecting?: boolean }) {
  const { newSignals, runChanged, acknowledge } = useSignalsRealtime(workspace,Boolean(destination),competitors)
  const router = useRouter()
  const reload = useEffectEvent(() => {
    if (document.hidden) return
    acknowledge()
    refreshPage(router,0)
  })
  useEffect(() => {
    if (!refreshWhileCollecting) return
    // Realtime says when a run changes. The slow timer covers a lost connection.
    const timer = window.setInterval(() => reload(),runChanged ? 500 : 30_000)
    return () => window.clearInterval(timer)
  }, [refreshWhileCollecting,runChanged])
  return <div role="status" aria-live="polite">
    {destination && newSignals > 0 ? <Button variant="outline" className="listening-live"
      onClick={() => {
        acknowledge()
        if (window.location.pathname + window.location.search === destination) router.refresh()
        else router.push(destination)
      }}>
      <Radio size={16} aria-hidden="true"/>{newSignals} new {newSignals === 1 ? 'signal' : 'signals'} collected <span>· View</span>
    </Button> : !destination && runChanged && !refreshWhileCollecting ? <Button variant="outline" className="listening-live"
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
