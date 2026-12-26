import { FixedTable } from '@/components/data-table'
import { formatPortalTime } from '@/lib/portal-time'
import type { Database } from '@/lib/database.types'
import { sourceProviderName } from './collection-providers'

type Usage = Database['public']['Functions']['collection_daily_usage']['Returns'][number]

export function collectionBudgetStatus(usage: Usage) {
  if (usage.daily_credits===0) return 'The daily credit limit is set to 0'
  if (usage.quota_credits>=usage.daily_credits) return 'The daily signal quota has been used'
  if (usage.workspace_started>=usage.workspace_limit) return 'The workspace reached its daily request limit'
  if (usage.workspace_started+usage.workspace_reserved>=usage.workspace_limit) return 'Queued runs hold the remaining workspace requests'
  if (usage.quota_credits+usage.reserved_credits>=usage.daily_credits) return 'In-flight and queued runs hold the remaining credits'
  return 'Budget available'
}

export function CollectionUsage({rows}: {rows:Usage[]}) {
  const workspace = rows[0]
  if (!workspace) return null
  const available = Math.max(0,workspace.workspace_limit-workspace.workspace_started-workspace.workspace_reserved)
  return <section className="panel" aria-label="Collection budget">
    <div className="panel-header"><div>
      <h2>Today’s collection budget</h2>
      <p>Workspace attempts: {workspace.workspace_started} of {workspace.workspace_limit} started · {workspace.workspace_reserved} reserved · {available} available</p>
      <p>Daily totals reset <time dateTime={workspace.resets_at}>{formatPortalTime(workspace.resets_at)}</time>. Only runs that save new signals use portal quota.</p>
      <p>Suppliers may charge per request, including runs with no new signals.</p>
    </div></div>
    <FixedTable label="Collection budget">
      <thead><tr><th>Provider</th><th>Supplier credits</th><th>Quota used</th><th>Reserved</th><th>Daily limit</th><th>Budget status</th></tr></thead>
      <tbody>{rows.map(row=><tr key={row.provider}>
        <th scope="row">{sourceProviderName(row.provider)}</th>
        <td>{row.charged_credits}{row.unknown_charges>0 && ' + '+row.unknown_charges+' unknown charge'+(row.unknown_charges===1?'':'s')}
          {row.pending_charges>0 && ' + '+row.pending_charges+' pending'}</td>
        <td>{row.quota_credits}</td><td>{row.reserved_credits}</td><td>{row.daily_credits}</td><td>{collectionBudgetStatus(row)}</td>
      </tr>)}</tbody>
    </FixedTable>
  </section>
}
