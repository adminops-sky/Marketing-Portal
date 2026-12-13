'use client'

import { useActionState, useState } from 'react'
import { ArrowRight, ChartNoAxesCombined } from 'lucide-react'
import { Submit } from '@/components/submit'
import { Button } from '@/components/ui/button'
import { formatPortalDate, formatPortalTime } from '@/lib/portal-time'
import { formatKpiValue } from './management-advice'
import { changeManagementKpiPilot, generateManagementAdvice } from './management-advice-action'
import { taskStates, type TaskState } from './contracts'
import { managementKpiLabels, type ManagementKpi, type ManagementKpiFact } from './management-evidence'
import styles from './command-center.module.css'

function emptyMetric(kind: ManagementKpi['kind']) {
  if (kind === 'delivery') return 'No completions with due dates'
  if (kind === 'review') return 'No submissions with a recorded first review'
  return 'No dated backlog history'
}

const evidenceAnchor = (id: string) => 'advisor-' + id
const count = (value: number) => value.toLocaleString('en')

function showEvidence(id: string) {
  const details = document.getElementById(evidenceAnchor(id))
  if (details instanceof HTMLDetailsElement) details.open = true
}

function kpiCount(kind: ManagementKpi['kind'], sample: Pick<ManagementKpi, 'numerator' | 'denominator' | 'eligible' | 'hasHistory'>) {
  const { numerator, denominator, eligible, hasHistory } = sample
  if (!hasHistory && !eligible) return 'History unavailable.'
  if (kind === 'delivery') return `${count(numerator)} on time of ${count(denominator)} dated completions · ${count(eligible)} total completions`
  if (kind === 'backlog') return `${count(numerator)} overdue of ${count(denominator)} dated open tasks · ${count(eligible)} total open`
  return `${count(denominator)} measured first reviews from ${count(eligible)} tracked submissions`
}

function factLabel(row: ManagementKpiFact) {
  if (row.kind === 'delivery') return row.value === null ? 'Due date missing' : row.value ? 'On time' : 'Late'
  if (row.kind === 'backlog') return row.value === null ? 'Due date missing' : row.value ? 'Overdue' : 'Within due date'
  return row.value === null ? 'First review unresolved at cutoff' : formatKpiValue(row.kind, row.value)
}

function FactRows({ rows, kind }: { rows: ManagementKpiFact[]; kind: ManagementKpi['kind'] }) {
  const [shown, setShown] = useState(15)
  if (!rows.length) return <p className={styles.advisorSampleNote}>No task rows for this period.</p>
  return <>
    <ul className={styles.advisorFactRows}>
      {rows.slice(0, shown).map(row => <li key={row.id}>
        <strong dir="auto">{row.title ?? 'Deleted task'}</strong>
        <span>{factLabel(row)}</span>
        {kind === 'review' ? <small>Submitted {formatPortalTime(row.at)}
          {row.relatedAt && ' · Reviewed ' + formatPortalTime(row.relatedAt)}</small>
          : <small>{row.due ? 'Due ' + formatPortalDate(row.due) : 'No due date'}
            {' · '}{kind === 'delivery' ? 'Completed ' + formatPortalTime(row.at) : taskStates[row.status as TaskState] ?? row.status}</small>}
      </li>)}
    </ul>
    {shown < rows.length && <Button variant="outline" size="sm" type="button" onClick={() => setShown(shown + 15)}>
      Show {Math.min(15, rows.length - shown)} more tasks
    </Button>}
  </>
}

function EvidenceDetail({ kpi }: { kpi: ManagementKpi }) {
  const { scope, kind, baseline, period, value, delta, hasHistory, id } = kpi
  let comparison = 'Comparison needs at least 3 measured tasks in each period.'
  if (!hasHistory || !baseline.hasHistory) comparison = 'Comparison needs more recorded task history.'
  else if (kind === 'backlog' && delta === null) comparison = 'Comparison needs dated open tasks at both cutoffs.'
  else if (delta !== null) {
    const direction = delta > 0 ? 'higher' : 'lower'
    const change = kind === 'delivery' ? count(Math.abs(delta)) + ' percentage points' : formatKpiValue(kind, Math.abs(delta))
    comparison = delta === 0 ? 'No change from the prior period.' : `${change} ${direction} than the prior period.`
  }
  return <details className={styles.advisorEvidence} id={evidenceAnchor(id)} tabIndex={-1}>
    <summary>
      <span dir="auto">{scope.label} · {managementKpiLabels[kind]}</span>
      <strong>{value === null ? emptyMetric(kind) : formatKpiValue(kind, value)}</strong>
    </summary>
    <div className={styles.advisorEvidenceBody}>
      <p>{comparison}</p>
      {[{ name: 'Current', period, sample: kpi }, { name: 'Prior', period: baseline.period, sample: baseline }]
        .map(({ name, period, sample }) => <section key={name} className={styles.advisorEvidencePeriod}>
          <h4>{name}{' · '}{kind === 'backlog' ? 'At ' + formatPortalTime(period.end)
            : formatPortalTime(period.start) + ' – ' + formatPortalTime(period.end)}</h4>
          <p>{kpiCount(kind, sample)}</p>
          {!sample.hasHistory && sample.rows.length > 0 && <p>Only part of this period has recorded task history.</p>}
          {sample.available && sample.value !== null && <p>{managementKpiLabels[kind]} · {formatKpiValue(kind, sample.value)}</p>}
          <FactRows rows={sample.rows} kind={kind}/>
        </section>)}
    </div>
  </details>
}

function KpiEvidence({ kpis }: { kpis: ManagementKpi[] }) {
  const scopes = [...new Map(kpis.map(kpi => [kpi.scope.id, kpi.scope])).values()]
  const kinds = ['delivery', 'backlog', 'review'] as const
  const isWorkspace = scopes.some(scope => scope.kind === 'department')
  return <section className={styles.advisorKpis} aria-labelledby="advisor-kpis">
    <h3 id="advisor-kpis">{isWorkspace ? 'Department KPIs' : 'Your team’s KPIs'}</h3>
    <p className={styles.advisorSampleNote}>Selected period in Cairo time. Partial history includes recorded events only. Backlog is measured at the cutoff.</p>
    <div className={styles.advisorTable} tabIndex={0} role="region" aria-label="KPI comparison">
      <table>
        <thead><tr>
          <th scope="col">{isWorkspace ? 'Department' : 'Scope'}</th>
          {kinds.map(kind => <th key={kind} scope="col">{managementKpiLabels[kind]}</th>)}
        </tr></thead>
        <tbody>{scopes.map(scope => <tr key={scope.id}>
          <th scope="row" dir="auto">{scope.label}</th>
          {kinds.map(kind => {
            const id = scope.id + '-' + kind
            const kpi = kpis.find(kpi => kpi.id === id)
            if (!kpi) return <td key={kind}>{emptyMetric(kind)}</td>
            const value = kpi.value === null ? emptyMetric(kind) : formatKpiValue(kind, kpi.value)
            return <td key={kind}>
              <a href={'#' + evidenceAnchor(id)} onClick={() => showEvidence(id)}
                aria-label={`${scope.label} ${managementKpiLabels[kind]}: ${value}. View evidence`}>{value}</a>
            </td>
          })}
        </tr>)}</tbody>
      </table>
    </div>
    <div>{kpis.map(kpi => <EvidenceDetail key={kpi.id + kpi.period.end} kpi={kpi}/>)}</div>
  </section>
}

export function ManagementAdvisor({ workspace, query, pilot }: { workspace:string; query:Record<string,string>; pilot?:boolean }) {
  const [result, generate, pending] = useActionState(generateManagementAdvice.bind(null, workspace, query), null)
  const [pilotError,togglePilot] = useActionState(
    () => changeManagementKpiPilot(workspace,pilot!==true),null,
  )
  return <section className="panel" aria-labelledby="management-advisor-heading">
    <header className={'panel-header ' + styles.advisorHeader}>
      <div>
        <h2 id="management-advisor-heading"><ChartNoAxesCombined size={18} aria-hidden="true"/>AI management advisor</h2>
        <p>Review department and individual performance for the selected period.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {pilot!==undefined && <form action={togglePilot}><Submit secondary>{pilot?'Pause KPI evidence':'Enable KPI evidence'}</Submit></form>}
        <form action={generate}><Submit>{result && 'suggestions' in result ? 'Refresh advice' : 'Get advice'}</Submit></form>
      </div>
    </header>
    <div aria-busy={pending}>
      {pilotError && <p className="px-4 py-3 text-sm" role="alert">{pilotError}</p>}
      {result && 'error' in result && <p className="px-4 py-3 text-sm" role="status">{result.error}</p>}
      {result && 'suggestions' in result && <div className={styles.advisorContent}>
        <p className={styles.advisorSource} role="status">
          {result.source}{'notice' in result && result.notice && ' · ' + result.notice}
        </p>
        {result.suggestions.length ? <ul className={styles.advisorCards}>{result.suggestions.map(item =>
          <li key={item.evidenceId ?? item.subject + item.measure}>
            <h3 dir="auto">{item.subject}</h3>
            <p className={styles.advisorMeasure}>{item.measure}</p>
            <p className={styles.advisorAction}><ArrowRight size={14} aria-hidden="true"/><span dir="auto">{item.action}</span></p>
            {item.followUp && <p className={styles.advisorFollowUp}>
              <strong>Follow up {formatPortalDate(item.followUp.date)}</strong><br/>{item.followUp.measure}
            </p>}
            {item.evidenceId && <a href={'#' + evidenceAnchor(item.evidenceId)} onClick={() => showEvidence(item.evidenceId!)}>
              View evidence
            </a>}
          </li>
        )}</ul> : <p className={styles.advisorSampleNote}>No action suggested from the available evidence.</p>}
        {result.kpis.length > 0 && <KpiEvidence kpis={result.kpis}/>}
      </div>}
    </div>
  </section>
}
