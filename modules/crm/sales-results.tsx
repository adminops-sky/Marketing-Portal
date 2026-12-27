import type { Desk, Pipeline } from './journey'

export function SalesResults({totals,pipelines}: {totals:Desk['totals']; pipelines:Pipeline[]}) {
  if (!totals) return <p className="panel p-4">No sales results available.</p>
  const metrics = [
    ['Inquiries', totals.inquiries], ['Qualified', totals.qualified],
    ['Accepted handoffs', totals.handoffs], ['Won deals', totals.won],
  ] as const
  return <section aria-label="Sales results" className="grid gap-4">
    <h2 className="text-base font-semibold">All-time sales · All accessible groups</h2>
    <dl className="metrics">
      {metrics.map(([label,value])=><div key={label} className="panel p-4">
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="mt-1 font-heading text-2xl font-semibold tabular-nums">{value.toLocaleString('en-GB')}</dd>
      </div>)}
    </dl>
    {!!totals.revenue?.length && <div className="panel">
      <header className="panel-header"><h2>Won revenue by pipeline</h2></header>
      <dl>{totals.revenue.map(row=><div key={row.pipeline+row.currency} className="flex flex-wrap justify-between gap-2 border-t px-4 py-3">
        <dt>{pipelines.find(p=>p.id===row.pipeline)?.name ?? row.pipeline}</dt>
        <dd className="font-semibold tabular-nums">{row.currency} {row.amount?.toLocaleString('en-GB') ?? 'Amount unavailable'}</dd>
      </div>)}</dl>
    </div>}
  </section>
}
