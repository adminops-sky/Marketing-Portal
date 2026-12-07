import Form from 'next/form'
import Link from 'next/link'
import { z } from 'zod'
import { Pagination } from '@/components/pagination'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { formatPortalDate } from '@/lib/portal-time'
import type { PeriodQuery } from './command-center-period'
import type { CommandCenterAnalytics } from './command-center-data'
import type { requireWorkspace } from './session'
import { TaskStatus } from './task-status'
import styles from './command-center.module.css'

const stages = ['backlog','todo','doing','changes','review','approved','done'] as const
const stageInput = z.enum(['open','all',...stages])
const workloadSize = 12
const taskPage = z.object({
  total:z.number().int().nonnegative(),
  statuses:z.record(z.string(),z.number().int().nonnegative()),
  rows:z.array(z.object({
    id:z.uuid(),title:z.string(),status:z.enum(stages),due:z.string().nullable(),
    person:z.uuid(),seconds:z.number().nonnegative().nullable(),
  })),
})
export type AnalyticsTaskPage = z.infer<typeof taskPage>
export type AnalyticsMember = Pick<CommandCenterAnalytics['members'][number],'id'|'name'|'progress'> & {title:string;href?:string}
type Stage = z.infer<typeof stageInput>
const workflow:Record<AnalyticsTaskPage['rows'][number]['status'],number> = {
  backlog:0,todo:1,doing:2,changes:2,review:3,approved:4,done:4,
}
const minutes = new Intl.NumberFormat('en',{maximumFractionDigits:1})

export function analyticsFilters(query:PeriodQuery) {
  const person = z.uuid().safeParse(query.assignee).data
  const stage = stageInput.safeParse(query.status).data ?? 'open'
  const page = typeof query.taskPage==='string' && /^[1-9]\d{0,3}$/.test(query.taskPage) ? Number(query.taskPage) : 1
  return {person,stage,page}
}

export function sampleAssignments(rows:AnalyticsTaskPage['rows'], filters:ReturnType<typeof analyticsFilters>) {
  const scoped = rows.filter(row=>!filters.person || row.person===filters.person)
  const statuses:Record<string,number> = {}
  for (const row of scoped) statuses[row.status] = (statuses[row.status] ?? 0) + 1
  const matching = scoped.filter(row=>filters.stage==='all' ||
    (filters.stage==='open' ? workflow[row.status]<4 : filters.stage===row.status))
  matching.sort((a,b)=>(a.due??'9999').localeCompare(b.due??'9999') || a.title.localeCompare(b.title))
  const page = Math.min(filters.page,Math.max(1,Math.ceil(matching.length/workloadSize)))
  return {page,result:{total:matching.length,statuses,rows:matching.slice((page-1)*workloadSize,page*workloadSize)}}
}

export async function currentAssignments(ctx:Awaited<ReturnType<typeof requireWorkspace>>,filters:ReturnType<typeof analyticsFilters>) {
  const fetchPage = async (page:number) => {
    const {data,error} = await ctx.db.rpc('command_center_task_page',{
      wid:ctx.workspace.id,person:filters.person??null,stage:filters.stage,page_number:page,
    })
    return error ? undefined : taskPage.safeParse(data).data
  }
  const result = await fetchPage(filters.page)
  const page = result ? Math.min(filters.page,Math.max(1,Math.ceil(result.total/workloadSize))) : 1
  return {page,result:result && page!==filters.page ? await fetchPage(page) : result}
}

export async function TaskAnalytics({members, assignments, filters, params, showTime, today}:{
  members:AnalyticsMember[]; assignments:ReturnType<typeof currentAssignments> | null; filters:ReturnType<typeof analyticsFilters>
  params:URLSearchParams; showTime:boolean; today:string
}) {
  const people = new Map(members.map(member=>[member.id,member]))
  const {person,stage} = filters
  const {page = 1,result} = await assignments ?? {}
  const options = Array.from(people.values()).sort((a,b)=>a.name.localeCompare(b.name))
  const currentStage = (value:Stage) => result && (value==='all'
    ? Object.values(result.statuses).reduce((sum,count)=>sum+count,0)
    : value==='open'
      ? stages.filter(status=>workflow[status]<4).reduce((sum,status)=>sum+(result.statuses[status]??0),0)
      : result.statuses[value]??0)
  const href = (nextStage:Stage=stage,nextPage=1) => {
    const query = new URLSearchParams(params)
    if (person) query.set('assignee',person)
    query.set('status',nextStage)
    if (nextPage>1) query.set('taskPage',String(nextPage))
    return '?'+query.toString()+'#task-analytics'
  }
  const assigneeName = person ? people.get(person)?.name ?? 'Selected assignee' : 'All team members'
  return <section className={'panel '+styles.analytics} id="task-analytics" aria-labelledby="task-analytics-title">
    <header className={'panel-header '+styles.analyticsHeader}><div><h2 id="task-analytics-title">Task analytics</h2>
      <p>Current assignments by status and assignee</p></div>
      <Form action="" scroll={false} prefetch={false} className={styles.assignmentFilter}>
        {Array.from(params).map(([name,value])=><input key={name} type="hidden" name={name} value={value}/>)}
        <input type="hidden" name="status" value={stage}/>
        <FormSelect key={person} label="Assignee" name="assignee" defaultValue={person??''} options={[
          {value:'',label:'All team members'},
          ...(person && !people.has(person) ? [{value:person,label:'Selected assignee'}] : []),
          ...options.map(member=>({value:member.id,label:member.name,detail:member.title})),
        ]}/>
        <Button type="submit" variant="outline" size="lg">Apply filter</Button>
      </Form>
    </header>
    {!result ? <p className="px-5 pb-5 text-sm" role="status">Current assignments could not be loaded.</p> : <>
      <nav aria-label="Task status" className={styles.statusFilters}>
        {(['open','all',...stages] as const).map(value=><Link key={value} href={href(value)} scroll={false} prefetch={false}
          aria-current={stage===value ? 'page' : undefined}>
          {value==='open'?'Open':value==='all'?'All':<TaskStatus status={value} variant="label"/>}
          <strong>{currentStage(value)?.toLocaleString('en')}</strong>
        </Link>)}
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
              <th role="rowheader" scope="row" className={styles.taskTitle}><bdi>{row.title}</bdi></th>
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
                {row.seconds===null ? '—' : minutes.format(row.seconds/60)+' min'}
              </td>}
            </tr>
          })}</tbody>
        </table>
        {result.total>workloadSize && <Pagination label="Task analytics pages" className={styles.analyticsPagination}
          page={page} total={result.total} size={workloadSize} href={next=>href(stage,next)}/>}
      </div> : <p className="px-5 py-5 text-sm text-muted-foreground">No assignments match these filters.</p>}
    </>}
  </section>
}
