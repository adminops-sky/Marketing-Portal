'use client'

import { saved, useActionError } from './feedback'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { changeQueue } from './actions'

export type Entry = {
  id: string; source: string; interest: string | null; received_at: string
  action?: 'claim' | 'release'
}

export function LeadList({ wid, queue, leads, now }: { wid: string; queue: Entry[]; leads: Entry[]; now: number }) {
  const [pending, start] = useTransition()
  const [notice, setNotice] = useActionError()
  const [filter, setFilter] = useState('')
  const matches = leads.filter(row => [row.interest,row.source].some(v => v?.toLowerCase().includes(filter.trim().toLowerCase())))
  function row(item: Entry) {
    const action = item.action
    const minutes = Math.max(0, Math.floor((now - Date.parse(item.received_at)) / 60000))
    return <li className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3" key={item.id}>
      <div className="min-w-0 wrap-anywhere">
        {action === 'claim' ? <strong>{item.interest || 'Interest unknown'}</strong> :
          <Link prefetch={false} className="font-semibold underline underline-offset-4" href={'/w/' + wid + '/crm?lead=' + item.id}>
            {item.interest || 'Interest unknown'}
          </Link>}
        <p className="text-sm text-muted-foreground">{item.source} · {minutes} min {action === 'claim' ? 'waiting' : 'since arrival'}</p>
      </div>
      {action && <Button disabled={pending} onClick={() => start(async () => {
        const error = await changeQueue(wid, item.id, action)
        setNotice(error)
        if (!error) saved(action === 'claim' ? 'Lead assigned to you.' : 'Released to the shared queue.')
      })}>{action === 'claim' ? 'Claim lead' : 'Release to queue'}</Button>}
    </li>
  }
  return <section className="panel">
    <div role="status" className="empty:hidden p-4 text-sm">{notice}</div>
    {queue.length > 0 && <><h2 className="p-4">Shared queue</h2><ul>{queue.map(row)}</ul></>}
    <div className="flex flex-wrap items-center justify-between gap-3 p-4">
      <h2>Visible leads</h2>
      <label><input aria-label="Filter visible leads" placeholder="Filter by source or interest" value={filter} onChange={e => setFilter(e.target.value)} /></label>
    </div>
    {matches.length ? <ul>{matches.map(row)}</ul> : <p className="p-4 text-sm">No matching leads.</p>}
    {leads.length === 100 && <p className="p-4 text-sm">Showing the latest 100 visible leads.</p>}
  </section>
}
