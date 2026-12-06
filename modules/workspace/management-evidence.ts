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
  const available = hasHistory && (denominator > 0 || (kind === 'backlog' && !rows.length))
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
    const delta = current.value !== null && baseline.value !== null && current.denominator >= threshold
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
  const add = (subject: string, measure: string, suggestedAction: string) =>
    evidence.push({ subject, measure, suggestedAction })

  const tasks = data.tasks
  if (tasks?.overdue) {
    add('Overdue delivery', `${tasks.overdue} overdue tasks in your scope.`,
      'Review the overdue queue with the assignees. Agree on a revised deadline or move blocked work to someone available.')
  }
  const accounts = data.accounts ?? []
  const singleAssigneeAccounts = accounts.filter(account => account.people === 1).length
  if (singleAssigneeAccounts) {
    add('Client coverage', `${singleAssigneeAccounts} of ${accounts.length} assigned client accounts have only one assignee on your team.`,
      'Confirm who can cover each account during absences and arrange a handoff where coverage is missing.')
  }
  const overCapacity = data.members.filter(member => member.capacity !== null
    && member.seconds > member.capacity * 3600)
  if (overCapacity.length) {
    add('Monthly hours', `${overCapacity.length} team members have logged more than their monthly hour target.`,
      'Check remaining commitments with the team and redistribute upcoming work where needed.')
  }
  if (tasks?.review) {
    add('Review queue', `${tasks.review} tasks are awaiting review.`,
      'Identify a reviewer for the oldest submissions and set aside a review window.')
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
  if (data.listening?.pending) {
    add('Signal review', `${data.listening.pending} of ${data.listening.signals} signals collected in the last seven days are pending review.`,
      'Schedule a triage session and assign an owner to follow up on signals that need a response.')
  }
  if (tasks?.rated && tasks.rating !== null) {
    add('Review quality', `Average task rating is ${tasks.rating.toFixed(1)} out of 5 across ${tasks.rated} rated tasks.`,
      'Read a sample of completed task reviews with the team and agree on one quality practice for the next assignment.')
  }
  if (tasks?.assigned) {
    add('Task delivery', `${tasks.finished} finished tasks out of ${tasks.assigned} tasks in scope.`,
      'Review the unfinished work against the next delivery dates and confirm each owner’s next step.')
  }
  if (accounts.length && !singleAssigneeAccounts) {
    add('Account coverage', `All ${accounts.length} visible accounts have at least one visible assigned staff member.`,
      'Check upcoming handoffs with account owners and confirm who can cover any planned absence.')
  }
  if (data.projects?.length) {
    const withoutTasks = data.projects.filter(project => project.assigned === 0).length
    if (tasks && withoutTasks) {
      add('Project planning', `${withoutTasks} of ${data.projects.length} visible projects have no tasks in scope.`,
        'Confirm which projects are active and capture the next deliverable and owner for each.')
    } else {
      add('Project portfolio', `${data.projects.length} projects in scope.`,
        'Review the next milestone with each project owner and flag dependencies that need a decision.')
    }
  }
  const logged = data.members.reduce((sum, member) => sum + member.seconds, 0)
  if (logged) {
    add('Tracked effort', `${(logged / 3600).toFixed(1)} hours logged by visible team members this month.`,
      'Compare logged hours with upcoming commitments and ask the team where extra coverage would help.')
  }
  return evidence
}
