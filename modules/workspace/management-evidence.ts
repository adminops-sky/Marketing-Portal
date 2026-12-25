import { z } from 'zod'
import type { CommandCenterAnalytics } from './command-center-data'
import type { ManagementEvidence } from './management-advice'

const instant = z.iso.datetime({ offset: true })
const periodSchema = z.object({ start: instant, end: instant })
const scope = z.object({ id: z.string(), label: z.string(), kind: z.enum(['department', 'team']) })
const kinds = ['delivery', 'backlog', 'review'] as const
const fact = z.object({
  id: z.uuid(), scope: z.string(), kind: z.enum(kinds), window: z.enum(['current', 'baseline']),
  title: z.string().nullable(), status: z.string(), due: z.iso.date().nullable(),
  at: instant, relatedAt: instant.nullable(), value: z.number().nonnegative().nullable(),
})

export const managementKpiReportSchema = z.object({
  current: periodSchema, baseline: periodSchema, captureSince: instant, scopes: z.array(scope), rows: z.array(fact),
})
export type ManagementKpiReport = z.infer<typeof managementKpiReportSchema>
export type ManagementKpiFact = z.infer<typeof fact>
type ManagementKpiKind = typeof kinds[number]

export const managementKpiLabels = {
  delivery: 'On-time delivery', backlog: 'Overdue backlog', review: 'Review turnaround',
} as const

function median(sorted: number[]) {
  const middle = Math.floor(sorted.length / 2)
  return (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2
}

function sample(kind: ManagementKpiKind, rows: ManagementKpiFact[], hasHistory: boolean) {
  const values = rows.flatMap(row => row.value === null ? [] : [row.value])
  const denominator = values.length
  const numerator = kind === 'review' ? denominator : values.reduce((sum, value) => sum + value, 0)
  const available = kind === 'backlog' ? hasHistory && (denominator > 0 || !rows.length) : denominator > 0
  const value = !available ? null : kind === 'backlog' ? numerator
    : kind === 'delivery' ? 100 * numerator / denominator : median(values.sort((a, b) => a - b))
  return { available, hasHistory, value, numerator, denominator, eligible: rows.length, rows }
}

export function buildManagementKpis(report: ManagementKpiReport) {
  const rowsByEvidence = new Map<string, ManagementKpiFact[]>()
  for (const row of report.rows) {
    const key = `${row.scope}-${row.kind}-${row.window}`
    const rows = rowsByEvidence.get(key) ?? []
    rows.push(row)
    rowsByEvidence.set(key, rows)
  }
  const captureSince = Date.parse(report.captureSince)
  return report.scopes.flatMap(scope => kinds.map(kind => {
    const id = `${scope.id}-${kind}`
    const backlog = kind === 'backlog'
    const coveredSince = (period: z.infer<typeof periodSchema>) => Date.parse(backlog ? period.end : period.start) >= captureSince
    const current = sample(kind, rowsByEvidence.get(id + '-current') ?? [], coveredSince(report.current))
    const baseline = sample(kind, rowsByEvidence.get(id + '-baseline') ?? [], coveredSince(report.baseline))
    // Small dated samples stay visible but cannot establish a period-over-period trend.
    const threshold = backlog ? 0 : 3
    const delta = current.hasHistory && baseline.hasHistory && current.value !== null && baseline.value !== null && current.denominator >= threshold
      && baseline.denominator >= threshold ? current.value - baseline.value : null
    return {
      ...current, id, scope, kind, period: report.current,
      baseline: { ...baseline, period: report.baseline }, delta,
      awaitingReview: current.rows.filter(row => row.value === 1 && row.status === 'review').length,
    }
  }))
}

export type ManagementKpi = ReturnType<typeof buildManagementKpis>[number]

export function managementEvidence(data: CommandCenterAnalytics): ManagementEvidence[] {
  const evidence: ManagementEvidence[] = []
  const add = (subject: string, measure: string, suggestedAction: string, kind?: ManagementKpiKind) =>
    evidence.push({ subject, measure, suggestedAction, kind })

  const taskCount = (count:number) => count===1 ? '1 task' : count+' tasks'
  const tasks = data.tasks
  if (tasks?.overdue) {
    add('Overdue delivery', `${tasks.overdue} overdue ${tasks.overdue === 1 ? 'task' : 'tasks'} in your scope.`,
      'Check what is delaying the oldest overdue task and agree on a deadline with its owner.', 'backlog')
  }
  const busiest = data.members.filter(member => member.overdue > 0).sort((a,b) => b.overdue - a.overdue)[0]
  if (busiest) {
    add(busiest.name, `${busiest.overdue} overdue out of ${busiest.assigned} assigned ${busiest.assigned === 1 ? 'task' : 'tasks'}, ${busiest.finished} finished.`,
      'Check which commitments can move to another teammate before assigning more work.')
  }
  if (tasks?.review) {
    add('Review queue', `${taskCount(tasks.review)} ${tasks.review===1?'is':'are'} awaiting review.`,
      'Assign a reviewer to the oldest submission and set a review time.', 'review')
  }
  if (tasks) {
    const activeMembers = data.members.filter(member => member.active > 0)
    const activeTotal = activeMembers.reduce((sum, member) => sum + member.active, 0)
    const peak = activeMembers.reduce((max, member) => Math.max(max, member.active), 0)
    if (data.members.length > 1 && activeTotal > 1 && peak > activeTotal / 2) {
      add('Workload balance', `One person carries ${peak} of ${activeTotal} active tasks assigned to visible team members.`,
        'Check effort and deadlines with the team, then move a task if another assignee has capacity.')
    }
  }
  if (tasks?.rated && tasks.rating !== null) {
    add('Review quality', `Average task rating is ${tasks.rating.toFixed(1)} out of 5 across ${tasks.rated} rated ${tasks.rated===1?'task':'tasks'}.`,
      'Read a sample of completed task reviews with the team and agree on one quality practice for the next assignment.')
  }
  if (tasks?.assigned && tasks.finished < tasks.assigned) {
    add('Task delivery', `${tasks.finished} of ${taskCount(tasks.assigned)} completed.`,
      'Review the unfinished work against the next delivery dates and confirm each owner’s next step.', 'delivery')
  }
  const logged = data.members.reduce((sum, member) => sum + member.seconds, 0)
  if (logged) {
    const hours = (logged / 3600).toFixed(1)
    add('Tracked effort', `${hours} ${hours==='1.0'?'hour':'hours'} logged by visible team members in this period.`,
      'Compare logged hours with upcoming commitments and ask the team where extra coverage would help.')
  }
  return evidence
}
