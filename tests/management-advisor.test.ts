import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildManagementKpis, managementEvidence, type ManagementKpiReport } from '../modules/workspace/management-evidence.ts'
import { resolveManagementAdvice } from '../modules/workspace/management-advice.ts'

const start = '2026-11-08T08:00:00Z'
const end = '2026-12-06T08:00:00Z'
const prior = '2026-10-11T08:00:00Z'
const scopes = [{ id: 'department-DG', label: 'Digital', kind: 'department' as const }]
const fact = (id: string, kind: 'delivery' | 'backlog' | 'review', fields: Record<string, unknown> = {}) => ({
  id, scope: 'department-DG', kind, window: 'current' as const, title: 'Internal ' + id, status: 'review',
  due: '2026-12-02', at: '2026-12-02T18:00:00Z', relatedAt: null, value: null, ...fields,
})
const report = {
  current: { start, end }, baseline: { start: prior, end: start }, captureSince: '2026-10-01T00:00:00Z', scopes,
  rows: [
    fact('ontime', 'delivery', { value: 1 }), fact('late', 'delivery', { value: 0 }),
    fact('no-due', 'delivery', { due: null }),
    fact('review-queue', 'backlog', { value: 1 }), fact('in-progress', 'backlog', { value: 1, status: 'doing' }),
    fact('within-due', 'backlog', { value: 0, due: '2026-12-06' }), fact('undated', 'backlog', { value: null, due: null }),
    fact('historical', 'backlog', { value: 1, window: 'baseline', due: '2026-11-01' }),
    fact('fast', 'review', { value: 3600, relatedAt: '2026-12-02T19:00:00Z' }),
    fact('slow', 'review', { value: 10800, relatedAt: '2026-12-02T21:00:00Z' }),
    fact('waiting', 'review'),
    fact('unknown-scope', 'backlog', { value: 1, scope: 'another-department' }),
  ],
} as ManagementKpiReport

test('scoped evidence reconciles dates, denominators, baseline and drill-down', () => {
  const [delivery, backlog, review] = buildManagementKpis(report)
  assert.equal(delivery.value, 50)
  assert.deepEqual([delivery.numerator, delivery.denominator, delivery.eligible], [1, 2, 3])
  assert.equal(delivery.baseline.available, false)
  assert.equal(backlog.value, 2)
  assert.deepEqual([backlog.numerator, backlog.denominator, backlog.eligible, backlog.awaitingReview], [2, 3, 4, 1])
  assert.equal(backlog.baseline.value, 1)
  assert.equal(backlog.delta, 1)
  assert.deepEqual(backlog.rows.filter(row => row.value === 1).map(row => row.id), ['review-queue', 'in-progress'])
  assert.equal(review.value, 7200)
  assert.deepEqual([review.numerator, review.denominator, review.eligible], [2, 2, 3])
  assert.equal(review.baseline.available, false)
  assert.deepEqual(delivery.period, { start, end })
})

test('shows recorded events during partial coverage and withholds comparisons', () => {
  const [delivery, backlog, review] = buildManagementKpis({ ...report, captureSince: '2026-11-16T00:00:00Z' })
  assert.equal(delivery.value, 50)
  assert.equal(delivery.hasHistory, false)
  assert.equal(backlog.value, 2)
  assert.equal(backlog.baseline.available, false)
  assert.equal(backlog.delta, null)
  assert.equal(review.value, 7200)
})

test('provider sees only aggregates and fallback stays actionable during an outage', async () => {
  const kpis = buildManagementKpis(report)
  let sent = ''
  const response = await resolveManagementAdvice(kpis, [], {
    key: 'fixture', provider: 'openai', request: async (_url, init) => {
      sent = JSON.parse(String(init?.body)).input
      return new Response(null, { status: 503 })
    },
  })
  assert.doesNotMatch(sent, /Digital|Internal|department-DG|unknown-scope|review-queue/)
  assert.match(sent, /backlog/)
  assert.equal(response.source, 'Metric-based guidance')
  assert.match(response.suggestions[0].measure, /1 of 2 overdue tasks/)
  assert.match(response.suggestions[0].action, /reviewer/i)
  assert.equal(response.suggestions[0].followUp?.date, '2026-12-13')
  assert.equal(response.suggestions[0].evidenceId, 'department-DG-backlog')
})

test('the advisor excludes client, project and listening suggestions',()=>{
  const evidence = managementEvidence({
    accounts:[{people:1}], projects:[{assigned:0}], listening:{signals:10,pending:9},
    tasks:{assigned:4,finished:1,overdue:2},
    members:[{name:'Employee A',overdue:2,assigned:0,finished:0,seconds:3600,active:3,review:1}],
  } as Parameters<typeof managementEvidence>[0])
  // Overdue work can be older than the selected dates, so it is a share of the open tasks.
  assert.equal(evidence.find(item=>item.subject==='Employee A')?.measure,'2 overdue out of 4 open tasks.')
  assert.doesNotMatch(JSON.stringify(evidence),/signal|client|project|account/i)
})

test('configured criteria reach the model without task names and only valid decisions survive', async () => {
  const settings = {priority:'delivery',instructions:'Prefer small interventions.',criteria:'Start with late deliveries.'} as const
  let requestBody = ''
  const result = await resolveManagementAdvice(buildManagementKpis(report), [], {
    provider:'openai',key:'fixture',request:async (_url,init)=>{
      requestBody=String(init?.body)
      const items=[{index:90,option:'primary'},{index:0,option:'primary',text:'unapproved'},
        {index:0,option:'alternative'},{index:0,option:'primary'}]
      return Response.json({output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({items})}]}]})
    },
  }, 'Test', undefined, settings)
  assert.match(requestBody,/Prefer small interventions/)
  assert.match(requestBody,/Start with late deliveries/)
  assert.doesNotMatch(requestBody,/Digital|Internal|department-DG|review-queue/)
  assert.equal(result.suggestions.length,1)
  assert.equal(result.suggestions[0].evidenceId,'department-DG-delivery')
  assert.match(result.suggestions[0].action,/handoff/)
})

test('late work that nobody has keeps its advice when the evidence has none', async () => {
  const [, backlog] = buildManagementKpis(report)
  const overview = managementEvidence({ tasks: { assigned: 3, finished: 0, overdue: 1 }, members: [] } as unknown as Parameters<typeof managementEvidence>[0])
  const measures = async (kpi: typeof backlog) => (await resolveManagementAdvice([kpi], overview)).suggestions.map(item => item.measure).join(' ')
  assert.match(await measures({ ...backlog, numerator: 0, value: 0, awaitingReview: 0 }), /overdue/)
  assert.equal((await measures(backlog)).match(/overdue/g)?.length, 1, 'the evidence speaks for itself')
})

test('metric fallback prioritizes missed deadlines over high volumes of successful work', async () => {
  const kpis=buildManagementKpis(report)
  const mostlyOnTime={...kpis[0],id:'mostly-on-time',numerator:99,denominator:100,value:99}
  const late={...kpis[0],id:'late',numerator:0,denominator:4,value:0}
  const result=await resolveManagementAdvice([mostlyOnTime,late,kpis[1]],[],undefined,undefined,undefined,
    {priority:'delivery',instructions:'',criteria:''})
  assert.deepEqual(result.suggestions.map(s=>s.evidenceId),['late','mostly-on-time',kpis[1].id])
})

test('paused KPI evidence respects review priority and avoids suggesting completed work',async()=>{
  const evidence=managementEvidence({
    tasks:{assigned:3,finished:3,review:1},members:[{name:'Alex',seconds:3600,active:0,overdue:0}],
  } as Parameters<typeof managementEvidence>[0])
  const result=await resolveManagementAdvice([],evidence,undefined,undefined,undefined,
    {priority:'review',instructions:'',criteria:''})
  assert.equal(result.suggestions[0].measure,'1 task is awaiting review.')
  assert.ok(!result.suggestions.some(item=>item.subject==='Task delivery'))
})
