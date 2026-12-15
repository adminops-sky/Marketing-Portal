import { DashboardFilterForm, DashboardLink } from './dashboard-navigation'
import Link from 'next/link'
import { z } from 'zod'
import { Pagination } from '@/components/pagination'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/fields'
import { formatPortalDate } from '@/lib/portal-time'
import { reportingDays, type chartPeriod, type PeriodQuery } from './command-center-period'
import type { CommandCenterAnalytics } from './command-center-data'
import type { requireWorkspace } from './session'
import { assignmentCounts } from './dashboard-counts'
import { TaskDistribution } from './task-review-summary'
import { DurationFields } from './duration-fields'
import { durationBounds, durationQueryParams } from './duration-filter'
import { LoggedTime } from './logged-time-value'
import { TaskStatus } from './task-status'
import styles from './command-center.module.css'
import { taskAnalyticsSearch } from './dashboard-range'

const stages = ['backlog','todo','doing','changes','review','approved','done'] as const
const stageInput = z.enum(['open','all',...stages])
const workloadSize = 12
const taskPage = z.object({
  total:z.number().int().nonnegative(),
  statuses:z.record(z.string(),z.number().int().nonnegative()),
  rows:z.array(z.object({
    id:z.uuid(),title:z.string(),created_at:z.string(),status:z.enum(stages),due:z.string().nullable(),
    person:z.uuid(),seconds:z.number().nonnegative().nullable(),
  })),
})
export type AnalyticsTaskPage = z.infer<typeof taskPage>
export type AnalyticsMember = Pick<CommandCenterAnalytics['members'][number],'id'|'name'|'progress'> & {title:string;href?:string}
type Stage = z.infer<typeof stageInput>
const workflow:Record<AnalyticsTaskPage['rows'][number]['status'],number> = {
  backlog:0,todo:1,doing:2,changes:2,review:3,approved:4,done:4,
}

export function analyticsFilters(query:PeriodQuery) {
  const person = z.uuid().safeParse(query.assignee).data
  const stage = stageInput.safeParse(query.status).data ?? 'open'
  const page = typeof query.taskPage==='string' && /^[1-9]\d{0,3}$/.test(query.taskPage) ? Number(query.taskPage) : 1
  return {person,stage,page,search:taskAnalyticsSearch(query.taskSearch),timeQuery:durationQueryParams(query),bounds:durationBounds(query)}
}

export async function currentAssignments(ctx:Awaited<ReturnType<typeof requireWorkspace>>,filters:ReturnType<typeof analyticsFilters>,period:ReturnType<typeof chartPeriod>) {
  const bounds=ctx.features.includes('time') ? filters.bounds : durationBounds({})
  if (!bounds.valid) return {page:1,error:'Enter valid tracked-time bounds in whole seconds.'}
  const fetchPage = async (page:number) => {
    const args={...reportingDays(period),wid:ctx.workspace.id,person:filters.person??null,stage:filters.stage,page_number:page}
    const filtered=bounds.min!==null || bounds.max!==null
    const durationArgs={min_seconds:bounds.min,max_seconds:bounds.max,exclusive_max:bounds.exclusive}
    const request = filters.search ? ctx.db.rpc('command_center_search_tasks',{...args,...durationArgs,query_text:filters.search})
      : filtered ? ctx.db.rpc('command_center_duration_tasks',{...args,...durationArgs})
      : ctx.db.rpc('command_center_period_tasks',args)
    const {data,error}=await request.abortSignal(AbortSignal.timeout(8000))
    if (error && (filtered || filters.search) && ['PGRST202','42883'].includes(error.code))
      return {error:filters.search ? 'Task search is unavailable until the database update is applied.' : 'Tracked-time filtering requires the latest database update.'}
    return {result:error ? undefined : taskPage.safeParse(data).data}
  }
  const {result,error} = await fetchPage(filters.page)
  const page = result ? Math.min(filters.page,Math.max(1,Math.ceil(result.total/workloadSize))) : 1
  return result && page!==filters.page ? {page,...await fetchPage(page)} : {page,result,error}
}

export async function TaskAnalytics({members, assignments, filters, params, showTime, today}:{
  members:AnalyticsMember[]; assignments:ReturnType<typeof currentAssignments> | null; filters:ReturnType<typeof analyticsFilters>
  params:URLSearchParams; showTime:boolean; today:string
}) {
  const people = new Map(members.map(member=>[member.id,member]))
  const {person,stage} = filters
  const {page = 1,result,error} = await assignments ?? {}
  const options = Array.from(people.values()).sort((a,b)=>a.name.localeCompare(b.name))
  const counts = assignmentCounts(result?.statuses ?? {})
  const href = (nextStage:Stage=stage,nextPage=1) => {
    const query = new URLSearchParams(params)
    if (filters.search) query.set('taskSearch',filters.search)
    if (person) query.set('assignee',person)
    if (showTime) for (const [key,value] of Object.entries(filters.timeQuery)) query.set(key,value)
    query.set('status',nextStage)
    if (nextPage>1) query.set('taskPage',String(nextPage))
    return '?'+query.toString()+'#task-analytics'
  }
  const assigneeName = person ? people.get(person)?.name ?? 'Selected assignee' : 'All team members'
  return <section className={'panel '+styles.analytics} id="task-analytics" aria-labelledby="task-analytics-title">
    <header className={'panel-header '+styles.analyticsHeader}><div><h2 id="task-analytics-title">Task analytics</h2>
      <p>Tasks created in this range. Tracked time includes stopped entries from the same range.</p></div>
      <DashboardFilterForm className={styles.assignmentFilter}>
        <input type="hidden" name="status" value={stage}/>
        <Field label="Task title"><Input key={filters.search} type="search" name="taskSearch" defaultValue={filters.search}
          maxLength={80} placeholder="Search tasks"/></Field>
        <FormSelect key={person} label="Assignee" name="assignee" defaultValue={person??''} options={[
          {value:'',label:'All team members'},
          ...(person && !people.has(person) ? [{value:person,label:'Selected assignee'}] : []),
          ...options.map(member=>({value:member.id,label:member.name,detail:member.title})),
        ]}/>
        {showTime && <DurationFields key={JSON.stringify(filters.timeQuery)} query={filters.timeQuery}/>}
        <div className={styles.assignmentFilterActions}>
          <Button type="submit" variant="outline" size="sm">Apply filters</Button>
          {showTime && filters.timeQuery.duration && filters.timeQuery.duration!=='any' && <DashboardLink
            href={'?'+new URLSearchParams({...Object.fromEntries(params),status:stage,...(person?{assignee:person}:{}),
              ...(filters.search?{taskSearch:filters.search}:{})})+'#task-analytics'}
            scroll={false} className="quiet-link">Reset duration</DashboardLink>}
        </div>
      </DashboardFilterForm>
    </header>
    {!result ? <p className="px-5 pb-5 text-sm" role="status">{error ?? 'Current assignments could not be loaded.'}</p> : <>
      <TaskDistribution totals={counts}/>
      <nav aria-label="Task status" className={styles.statusFilters}>
        {(['open','all',...stages] as const).map(value=><DashboardLink key={value} href={href(value)} scroll={false} prefetch={false}
          aria-current={stage===value ? 'page' : undefined}>
          {value==='open'?'Open':value==='all'?'All':<TaskStatus status={value} variant="label"/>}
          <strong>{(value==='open' || value==='all' ? counts[value] : result.statuses[value]??0).toLocaleString('en')}</strong>
        </DashboardLink>)}
      </nav>
      <div className={styles.assignmentSummary}>
        <strong><bdi>{assigneeName}</bdi></strong>
        <span><strong>{result.total.toLocaleString('en')}</strong> {result.total===1?'task':'tasks'}</span>
      </div>
      {result.rows.length>0 ? <div className={styles.assignments}>
        <table role="table" aria-label="Current task assignments">
          <thead role="rowgroup"><tr role="row">
            <th role="columnheader" className={styles.taskTitle} scope="col">Task</th>
            <th role="columnheader" className={styles.taskStage} scope="col">Progress</th>
            <th role="columnheader" className={styles.taskStatus} scope="col">Status</th>
            <th role="columnheader" className={styles.taskAssignee} scope="col">Assigned to</th>
            <th role="columnheader" className={styles.taskDue} scope="col">Due</th>
            {showTime && <th role="columnheader" className={styles.taskTime} scope="col">Tracked time</th>}
          </tr></thead>
          <tbody role="rowgroup">{result.rows.map(row=>{
            const member = people.get(row.person)
            const step = workflow[row.status]
            const overdue = row.due && row.due<today && step<4
            return <tr key={row.id} role="row">
              <th role="rowheader" scope="row" className={styles.taskTitle}><bdi>{row.title}</bdi><small className="block font-normal">Created {formatPortalDate(row.created_at)}</small></th>
              <td role="cell" className={styles.taskStage}>
                <span className={styles.stageCount}>{step} of 4 stages</span>
                <progress className="team-completion" value={step} max={4} aria-hidden="true"/>
              </td>
              <td role="cell" className={styles.taskStatus}><TaskStatus status={row.status} variant="label"/></td>
              <td role="cell" className={styles.taskAssignee}>
                <span className={styles.mobileLabel} aria-hidden="true">Assigned to</span>
                {member?.href ? <Link className="quiet-link" href={member.href}><bdi>{member.name}</bdi></Link>
                  : <bdi>{member?.name ?? 'Workspace member'}</bdi>}
                {member?.title && <small><bdi>{member.title}</bdi></small>}
              </td>
              <td role="cell" className={styles.taskDue}>
                <span className={styles.mobileLabel} aria-hidden="true">Due</span>
                {row.due ? <time dateTime={row.due}>{formatPortalDate(row.due,true)}</time> : '—'}
                {overdue && <small className={styles.overdue}>Overdue</small>}
              </td>
              {showTime && <td role="cell" className={styles.taskTime}>
                <span className={styles.mobileLabel} aria-hidden="true">Tracked time</span>
                <LoggedTime seconds={row.seconds} unit="auto"/>
              </td>}
            </tr>
          })}</tbody>
        </table>
        {result.total>workloadSize && <Pagination label="Task analytics pages" className={styles.analyticsPagination}
          page={page} total={result.total} size={workloadSize} href={next=>href(stage,next)} linkComponent={DashboardLink}/>}
      </div> : <p className="px-5 py-5 text-sm text-muted-foreground">No assignments match these filters.</p>}
    </>}
  </section>
}
