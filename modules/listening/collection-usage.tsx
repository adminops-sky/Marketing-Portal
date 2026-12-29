import { FixedTable } from '@/components/data-table'
import { formatPortalTime } from '@/lib/portal-time'
import type { Database } from '@/lib/database.types'
import { sourceProviderName } from './collection-providers'

type Usage = Database['public']['Functions']['collection_daily_usage']['Returns'][number]

export function collectionBudgetStatus(usage: Usage) {
  if (usage.daily_credits===0) return 'The daily credit limit is set to 0'
  if (usage.quota_credits>=usage.daily_credits) return 'Today’s credits are used up'
  if (usage.quota_credits+usage.reserved_credits>=usage.daily_credits) return 'Running and queued runs hold the remaining credits'
  return 'Credits available'
}

export function CollectionUsage({rows}: {rows:Usage[]}) {
  if (!rows.length) return null
  return <section className="panel" aria-label="Collection budget">
    <div className="panel-header"><div>
      <h2>Today’s collection budget</h2>
      <p>Every credit counts, also of business searches. A request without a known price counts as 1.</p>
      <p>The count starts again <time dateTime={rows[0].resets_at}>{formatPortalTime(rows[0].resets_at)}</time>.</p>
    </div></div>
    <FixedTable label="Collection budget">
      <thead><tr><th>Provider</th><th>Credits used</th><th>Reserved</th><th>Daily limit</th><th>Status</th></tr></thead>
      <tbody>{rows.map(row=><tr key={row.provider}>
        <th scope="row">{sourceProviderName(row.provider)}</th>
        <td>{row.quota_credits}{row.unknown_charges>0 && ', '+row.unknown_charges+' with an unknown price'}</td><td>{row.reserved_credits}</td><td>{row.daily_credits}</td><td>{collectionBudgetStatus(row)}</td>
      </tr>)}</tbody>
    </FixedTable>
  </section>
}
