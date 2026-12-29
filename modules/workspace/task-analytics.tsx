import { CountMenu } from '@/components/count-menu'
import { DataTable, TablePanel, type Column } from '@/components/data-table'
import { LoadFailure } from '@/components/load-failure'
import { tableState } from '@/lib/table-state'
import { DashboardFilterForm, DashboardLink } from './dashboard-navigation'
import Link from 'next/link'
import { z } from 'zod'
import { Button, buttonVariants } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Empty, Field } from '@/components/fields'
import { daysLate, formatPortalDate } from '@/lib/portal-time'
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
const workflow:Record<AnalyticsTaskPage['rows'][number]['status'],number> = {
  backlog:0,todo:1,doing:2,changes:2,review:3,approved:4,done:4,
}

export function analyticsFilters(query:PeriodQuery) {
  const person = z.uuid().safeParse(query.assignee).data
  const stage = stageInput.safeParse(query.status).data ?? 'open'
  const search = taskAnalyticsSearch(query.taskSearch)
  const timeQuery = durationQueryParams(query)
  const table = tableState('',query,{prefix:'task',hash:'#task-analytics',sorts:['title','status','due','seconds'],sort:'due',
    filters:{taskSearch:search,assignee:person??'',...(query.duration==='any' ? {} : timeQuery)},keep:{status:stage}})
  // The counts are always there. The list opens for anyone who asks for it, or for one status, person or title.
  const listed = ['status','assignee','taskSearch','taskPage','taskSize','taskSort',...Object.keys(timeQuery)].some(name=>query[name]!==undefined)
  return {person,stage,search,timeQuery,bounds:durationBounds(query),table,listed}
}

export async function currentAssignments(ctx:Awaited<ReturnType<typeof requireWorkspace>>,filters:ReturnType<typeof analyticsFilters>,period:ReturnType<typeof chartPeriod>) {
  const bounds=ctx.features.includes('time') ? filters.bounds : durationBounds({})
  if (!bounds.valid) return {invalid:true,page:1,result:undefined,error:null}
  const {page:wanted,size,sort}=filters.table
  const fetchPage = async (page:number) => {
    const {data,error}=await ctx.db.rpc('command_center_search_tasks',{...reportingDays(period),wid:ctx.workspace.id,person:filters.person??null,
      stage:filters.stage,page_number:page,page_size:size,sort_by:sort,query_text:filters.search||null,
      min_seconds:bounds.min,max_seconds:bounds.max,exclusive_max:bounds.exclusive}).abortSignal(AbortSignal.timeout(8000))
    return {invalid:false,page,error,result:error ? undefined : taskPage.safeParse(data).data}
  }
  const first = await fetchPage(wanted)
  const last = Math.max(1,Math.ceil((first.result?.total??0)/size))
  return first.result && wanted>last ? fetchPage(last) : first
}

type Assignment = AnalyticsTaskPage['rows'][number]
const assignmentColumns = (people:Map<string,AnalyticsMember>,showTime:boolean,today:string,tasksHref:string):Column<Assignment>[] => [
  {label:'Task',sort:'title',className:styles.taskTitle,cell:row=><><Link prefetch={false} href={tasksHref+'?task='+row.id}><bdi>{row.title}</bdi></Link><small>Created {formatPortalDate(row.created_at)}</small></>},
  {label:'Status',sort:'status',cell:row=><div className={styles.stage}>
    <TaskStatus status={row.status} variant="label"/>
    <small>{workflow[row.status]} of 4 stages</small>
  </div>},
  {label:'Assigned to',cell:row=>{
    const member = people.get(row.person)
    return <>{member?.href ? <Link className="name-link" href={member.href}><bdi>{member.name}</bdi></Link> : <bdi>{member?.name ?? 'Workspace member'}</bdi>}
      {member?.title && <small><bdi>{member.title}</bdi></small>}</>
  }},
  {label:'Due',sort:'due',cell:row=>{
    const late = row.due && workflow[row.status]<4 && daysLate(row.due,today)
    return <>{row.due ? <time dateTime={row.due}>{formatPortalDate(row.due,true)}</time> : '—'}{late && <small className={styles.overdue}>{late}</small>}</>
  }},
  ...(showTime ? [{label:'Tracked time',sort:'seconds',cell:(row:Assignment)=><LoggedTime seconds={row.seconds} unit="auto"/>}] : []),
]

export async function TaskAnalytics({members, assignments, filters, showTime, today, tasksHref}:{
  members:AnalyticsMember[]; assignments:ReturnType<typeof currentAssignments> | null; filters:ReturnType<typeof analyticsFilters>
  showTime:boolean; today:string; tasksHref:string
}) {
  const people = new Map(members.map(member=>[member.id,member]))
  const {person,stage} = filters
  const loaded = await assignments
  const result = loaded?.result
  const table = {...filters.table,page:loaded?.page ?? 1}
  const options = Array.from(people.values()).sort((a,b)=>a.name.localeCompare(b.name))
  const counts = assignmentCounts(result?.statuses ?? {})
  const statusHref = (status:string)=>'?'+new URLSearchParams({...table.params,status})+'#task-analytics'
  return <TablePanel id="task-analytics" label="Task assignments">
    {filters.listed && <header className={styles.analyticsHeader}>
      <DashboardFilterForm className={styles.assignmentFilter}>
        {Object.entries(table.kept).map(([name,value])=><input key={name} type="hidden" name={name} value={value}/>)}
        <Field label="Task title"><Input key={filters.search} type="search" name="taskSearch" defaultValue={filters.search}
          maxLength={80} placeholder="Search tasks"/></Field>
        <FormSelect key={person} label="Assignee" name="assignee" defaultValue={person??''} options={[
          {value:'',label:'All team members'},
          ...(person && !people.has(person) ? [{value:person,label:'Selected assignee'}] : []),
          ...options.map(member=>({value:member.id,label:member.name,detail:member.title})),
        ]}/>
        {showTime && <DurationFields key={JSON.stringify(filters.timeQuery)} query={filters.timeQuery}/>}
        <div className={styles.assignmentFilterActions}>
          <Button type="submit" variant="outline" size="lg">Apply filters</Button>
          {table.clear && <DashboardLink href={table.clear} scroll={false} className={buttonVariants({variant:'ghost',size:'lg'})}>Clear filters</DashboardLink>}
        </div>
      </DashboardFilterForm>
    </header>}
    {result && <div className={styles.taskCounts}>
      <TaskDistribution totals={counts}/>
      <div className={styles.statusMenu}>
        <CountMenu label="Status" value={stage} linkComponent={DashboardLink} groups={[
          {choices:[{id:'open',label:'Open',count:counts.open,href:statusHref('open')},{id:'all',label:'All',count:counts.all,href:statusHref('all')}]},
          {label:'By status',choices:stages.map(id=>({id,label:<TaskStatus status={id} variant="label"/>,count:result.statuses[id] ?? 0,href:statusHref(id)}))},
        ]}/>
        <DashboardLink className={buttonVariants({variant:'outline',size:'lg'})} scroll={false} prefetch={false} aria-expanded={filters.listed}
          href={filters.listed ? '?#task-analytics' : statusHref(stage)}>{filters.listed ? 'Hide the list' : 'Show the list'}</DashboardLink>
      </div>
    </div>}
    {(filters.listed || !result) && <DataTable label="Current task assignments" table={table} columns={assignmentColumns(people,showTime,today,tasksHref)} linkComponent={DashboardLink}
      rows={result?.rows ?? []} total={result?.total}
      failure={loaded?.invalid ? <p role="alert">Enter valid tracked-time bounds in whole seconds.</p>
        : !result && <LoadFailure what="Task assignments" from="Task analytics" error={loaded?.error}/>}
      empty={<Empty title="No matching assignments">Try another status, assignee or title.</Empty>}/>}
  </TablePanel>
}
