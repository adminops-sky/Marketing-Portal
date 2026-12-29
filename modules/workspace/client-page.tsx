import type { ReactNode } from 'react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { z } from 'zod'
import { FixedTable } from '@/components/data-table'
import { Empty } from '@/components/fields'
import { LoadFailure } from '@/components/load-failure'
import { PageHeading } from '@/components/page-heading'
import { Pagination } from '@/components/pagination'
import { PendingLink } from '@/components/pending-link'
import { Submit } from '@/components/submit'
import { buttonVariants } from '@/components/ui/button'
import { dayText } from '@/lib/portal-time'
import { tableState, type TableState } from '@/lib/table-state'
import { crmAccess } from '@/modules/crm/access'
import { money } from '@/modules/crm/report-data'
import { getGoogleReportAccess } from '@/modules/google/server'
import { ClientFiles } from '@/modules/integrations/client-files'
import { signalAbilities } from '@/modules/listening/signal-access'
import { sentimentChoices } from '@/modules/listening/signal-labels'
import { SignalRow } from '@/modules/listening/signal-row'
import { networks } from '@/modules/meta/social-contracts'
import { assignClient } from './account-actions'
import { EditClient } from './client-form'
import { ClientHealth } from './client-health'
import { clientDetails, type ClientRecord } from './clients'
import { clientOptions, ClientStatusBadge } from './clients-view'
import { sourceAdmins } from './contracts'
import { collectionProviders, signals } from './data'
import type { DirectoryQuery } from './directory-filters'
import { workspaceViewPath } from './navigation'
import { ConfirmAction } from './record-controls'
import type { requireWorkspace } from './session'
import { canManageAccounts } from './time-management'
import directory from './directory.module.css'
import s from './clients.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

const listKeys = ['q','status','health','team','sort','size','page']
const quiet = (text:string)=><span className="text-muted-foreground">{text}</span>
const count = new Intl.NumberFormat('en',{maximumFractionDigits:1})
const tile = (label:string,value:number,href:string,note?:ReactNode)=><div>
  <Link prefetch={false} href={href}>{label}<strong>{count.format(value)}</strong></Link>{note && <small>{note}</small>}</div>

export async function ClientPage({ctx,query}:{ctx:Context;query:DirectoryQuery}) {
  const client = z.uuid().safeParse(query.account).data
  if (!client) notFound()
  const wid = ctx.workspace.id, path = workspaceViewPath(wid,'accounts')
  const manages = canManageAccounts(ctx.role)
  // The list as this person left it, so the way back keeps its filters.
  const list = Object.entries(query).filter((entry):entry is [string,string]=>listKeys.includes(entry[0]) && typeof entry[1]==='string' && !!entry[1])
  const posts = tableState(path,query,{prefix:'post',keep:{...Object.fromEntries(list),account:client,tab:'feedback'},hash:'#posts'})
  const [{data:record,error},crm,google,options,crew,found] = await Promise.all([ctx.db.rpc('client_page',{wid,client}),crmAccess(ctx),getGoogleReportAccess(ctx),
    manages && ctx.sectionLevels.accounts!=='view' ? clientOptions(ctx) : null,manages && query.tab==='people' ? readCrew(ctx,client) : null,
    ctx.listening && query.tab==='feedback' ? readPosts(ctx,client,posts).catch((error:Error)=>error) : null])
  // The database gives the same answer for a client that does not exist and for one this person may not open.
  if (error?.code==='42501') notFound()
  const back = <Link className={buttonVariants({variant:'ghost',size:'lg',className:'-ms-2.5 mb-3'})} href={path+(list.length ? '?'+new URLSearchParams(list) : '')}>
    <ArrowLeft aria-hidden="true"/>Back to clients</Link>
  if (error || !record) return <>{back}<PageHeading title="Client" description="Details, work and people of one client."/>
    <LoadFailure what="The client" error={error} from="Client"/></>

  const {name,status,groupName,health,canEdit} = record
  const tabs:Record<string,string> = {overview:'Overview',...(ctx.features.includes('projects') && {projects:'Projects'}),
    ...(ctx.features.includes('assets') && {files:'Files'}),...(record.feedback && {feedback:'Feedback'}),people:'People'}
  const tab = typeof query.tab==='string' && Object.hasOwn(tabs,query.tab) ? query.tab : 'overview'
  const address = (tab:string)=>path+'?'+new URLSearchParams([...list,['account',client],...(tab==='overview' ? [] : [['tab',tab]])])
  return <>
    {back}
    <header className="page-heading"><div>
      <h1><bdi>{name}</bdi></h1>
      <div className={s.marks}><ClientStatusBadge status={status}/><bdi>{groupName}</bdi><ClientHealth rules={health} reasons/></div>
    </div>
      {canEdit && (options?.error ? <LoadFailure what="The edit form" error={options.error} from="Edit client"/>
        : <EditClient wid={wid} client={clientDetails(record)} market={ctx.listening} {...options?.data}/>)}
    </header>
    <Totals ctx={ctx} record={record} leads={crm.pages.includes('crmLeads')} files={address('files')} feedback={address('feedback')}/>
    <nav aria-label={'Pages about '+name} className={s.tabs}>{Object.entries(tabs).map(([key,label])=>
      <PendingLink key={key} prefetch={false} scroll={false} href={address(key)} aria-current={key===tab ? 'page' : undefined}>{label}</PendingLink>)}</nav>
    {tab==='files' ? <ClientFiles ctx={ctx} client={client} path={address('files')}/>
      : tab==='feedback' && record.feedback && found ? <Feedback ctx={ctx} client={client} numbers={record.feedback} found={found} table={posts}/>
      : tab==='projects' ? <Projects ctx={ctx} record={record}/>
      : tab==='people' ? <People wid={wid} record={record} crew={crew} names={options?.data?.managers} back={address('people').split('?')[1]}/>
      : <Overview ctx={ctx} record={record} google={google}/>}
  </>
}

/** Complaints to review, also older ones, so this link has no period. */
const toReview = (wid:string,client:string)=>workspaceViewPath(wid,'signals')+'?client='+client+'&flag=waiting'

function Totals({ctx:{features,workspace:{id:wid}},record:{id,leads,tasks,logged,files,feedback},leads:opensLeads,files:filesHref,feedback:feedbackHref}:{
  ctx:Context;record:ClientRecord;leads:boolean;files:string;feedback:string
}) {
  const to = (view:Parameters<typeof workspaceViewPath>[1],more='')=>workspaceViewPath(wid,view)+'?client='+id+more
  return <section aria-label="Totals" className={'panel '+s.tiles}>
    {opensLeads && leads && tile('Leads',leads.all,to('crmLeads'),<>
      <Link prefetch={false} href={to('crmLeads','&state=open')}>{count.format(leads.open)} open</Link>
      <Link prefetch={false} href={to('crmLeads','&state=won')}>{count.format(leads.won)} won</Link></>)}
    {features.includes('tasks') && tile('Open tasks',tasks.open,to('tasks','&state=open'),tasks.late ? tasks.late+' late' : 'None late')}
    {features.includes('time') && tile('Hours',logged/3600,to('time','&period=30'),'In the last 30 days')}
    {features.includes('assets') && tile('Files',files,filesHref)}
    {feedback && tile('New posts',feedback.posts,feedbackHref,<>In the last 30 days{feedback.waiting>0 &&
      <Link prefetch={false} href={toReview(wid,id)}>{count.format(feedback.waiting)} {feedback.waiting===1 ? 'complaint' : 'complaints'} to review</Link>}</>)}
  </section>
}

const Panel = ({title,note,children}:{title:string;note?:ReactNode;children:ReactNode})=><section className="panel">
  <header className="panel-header"><div><h2>{title}</h2>{note && <p>{note}</p>}</div></header>{children}</section>

function contract({contractStart:start,contractEnd:end}:ClientRecord) {
  const day = (value:string)=>dayText(value,'UTC')
  return start && end ? day(start)+' to '+day(end) : end ? 'Until '+day(end) : start ? 'Since '+day(start) : quiet('No dates')
}

function Overview({ctx,record,google}:{ctx:Context;record:ClientRecord;google:boolean}) {
  const {id,manager,teams,contacts,notes,market,feedback,accounts,fee} = record
  const leads = teams.find(team=>team.leads)
  return <div className={directory.record}>
    <div className={directory.recordMain}>
      <Panel title="Contact people">{contacts.length ? <ul className={s.list}>{contacts.map(({name,job,email,phone},index)=><li key={index}>
        <span><strong><bdi>{name}</bdi></strong>{job && <small className="block"><bdi>{job}</bdi></small>}</span>
        {phone && <a href={'tel:'+phone}><bdi dir="ltr">{phone}</bdi></a>}
        {email && <a href={'mailto:'+email}><bdi dir="ltr">{email}</bdi></a>}
      </li>)}</ul> : <p className={s.notes}>{quiet('No contact people yet.')}</p>}</Panel>
      <Panel title="Notes"><p className={s.notes} dir="auto">{notes || quiet('No notes yet.')}</p></Panel>
      {feedback && <Panel title="Market"><p className={s.notes} dir="auto">{market || quiet('No market description yet.')}</p></Panel>}
      {ctx.features.includes('portfolio') && <Panel title="Pages and ad accounts">{accounts.length ? <ul className={s.list}>{accounts.map(({id,name,provider})=><li key={id}>
        <strong><bdi>{name}</bdi></strong><small>{networks[provider as keyof typeof networks] ?? provider}</small></li>)}</ul>
        : <p className={s.notes}>{quiet('No page or ad account is linked to this client yet.')}</p>}</Panel>}
    </div>
    <aside className={'panel '+directory.recordInfo} aria-label="Client details">
      <dl className={directory.facts}>
        <div><dt>Account manager</dt><dd>{manager ? <bdi>{manager.name}</bdi> : quiet('Nobody yet')}</dd></div>
        <div><dt>Teams</dt><dd>{teams.length ? <bdi>{teams.map(team=>team.name).join(', ')}</bdi> : quiet('No teams')}</dd></div>
        <div><dt>Gets new leads</dt><dd>{leads ? <bdi>{leads.name}</bdi> : 'Default team'}</dd></div>
        <div><dt>Contract</dt><dd>{contract(record)}</dd></div>
        {fee!==undefined && <div><dt>Monthly fee</dt><dd>{fee ? money([fee]) : quiet('Not set')}</dd></div>}
      </dl>
      {record.google && google && <div><Link className="quiet-link" href={workspaceViewPath(ctx.workspace.id,'googleReports')+'?client='+id}>Google reports</Link></div>}
    </aside>
  </div>
}

function Projects({ctx:{features,workspace:{id:wid}},record:{id,projects}}:{ctx:Context;record:ClientRecord}) {
  const lists = (['campaigns','tasks'] as const).filter(view=>features.includes(view))
  return <Panel title="Projects">
    {projects.length ? <>
      <FixedTable label="Projects of this client">
        <thead><tr><th scope="col">Project</th>{features.includes('campaigns') && <th scope="col">Campaigns</th>}{features.includes('tasks') && <th scope="col">Open tasks</th>}</tr></thead>
        <tbody>{projects.map(project=><tr key={project.id}>
          <th scope="row"><Link href={workspaceViewPath(wid,'projects')+'?project='+project.id}><bdi>{project.name}</bdi></Link></th>
          {features.includes('campaigns') && <td>{project.campaigns}</td>}{features.includes('tasks') && <td>{project.open}</td>}</tr>)}</tbody>
      </FixedTable>
      {lists.length>0 && <footer className="panel-footer flex-wrap gap-x-5!">{lists.map(view=>
        <Link key={view} className="quiet-link" prefetch={false} href={workspaceViewPath(wid,view)+'?client='+id}>All {view} of this client</Link>)}</footer>}
    </> : <Empty title="No projects yet">An owner or admin can choose this client on a project.</Empty>}
  </Panel>
}

/** The newest posts and comments about a client, with what a person needs to review them. */
const readPosts = (ctx:Context,client:string,{page,size}:TableState)=>Promise.all([signals(ctx,{client,newest:true,page,size}),
  ctx.db.rpc('signal_sentiment_catalog',{wid:ctx.workspace.id}),sourceAdmins.includes(ctx.role) ? collectionProviders(ctx) : null])

function Feedback({ctx,client,numbers:{posts,questions,buyers,waiting},found,table}:{
  ctx:Context;client:string;numbers:NonNullable<ClientRecord['feedback']>;found:Awaited<ReturnType<typeof readPosts>>|Error;table:TableState
}) {
  const wid = ctx.workspace.id, back = 'client='+client, path = workspaceViewPath(wid,'signals')+'?'+back, month = 'In the last 30 days'
  const totals = <section aria-label="Feedback numbers" className={'panel '+s.tiles}>
    {tile('Posts',posts,path+'&period=30d',month)}
    {tile('Questions',questions,path+'&sentiment=inquiry&period=30d',month)}
    {tile('People who want to buy',buyers,path+'&segment=purchase+intent&period=30d',month)}
    {tile('Complaints to review',waiting,toReview(wid,client))}
  </section>
  if (found instanceof Error) return <>{totals}<LoadFailure what="The posts of this client" error={found} from="Client feedback"/></>
  const [{rows,page,total},catalog,providers] = found
  const sentiments = sentimentChoices(catalog.data), can = signalAbilities(ctx,providers)
  return <>
    {totals}
    {rows.length ? <section id="posts" aria-label="Newest posts and comments" className="signal-list mt-4">{rows.map(signal=>
      <SignalRow key={signal.id} {...{wid,signal,sentiments,back}} can={can(signal)} href={path+'&id='+signal.id}/>)}</section>
      : <section className="panel mt-4"><Empty title="No posts yet">Add a page of this client in <Link className="quiet-link" href={workspaceViewPath(wid,'sources')}>Sources</Link>.</Empty></section>}
    <Pagination label="Post pages" page={page} total={total} size={table.size} href={n=>table.href({page:String(n)})} sizeHref={n=>table.href({size:String(n)})}/>
  </>
}

type Crew = Awaited<ReturnType<typeof readCrew>>
function People({crew,...props}:{wid:string;record:ClientRecord;crew:Crew|null;names?:{id:string;name:string}[];back:string}) {
  const {teams} = props.record
  return <div className="grid gap-4">
    <Panel title="Teams" note={teams.length>0 && 'Everyone in these teams works for this client, and so does whoever leads a team above them.'}>
      {teams.length ? <ul className={s.list}>{teams.map(({id,name,leads})=><li key={id}><strong><bdi>{name}</bdi></strong>{leads && <span className="badge normal-case!">Gets new leads</span>}</li>)}</ul>
        : <p className={s.notes}>{quiet('No team works for this client yet.')}</p>}
    </Panel>
    {crew && <AssignedPeople crew={crew} {...props}/>}
  </div>
}

const assignable = z.array(z.object({id:z.uuid(),email:z.string().nullable(),department:z.string().nullable(),assigned:z.boolean(),
  /** The team that brings this person to the client. */
  team:z.string().nullable()}))

/** Everyone who can work on clients. */
const readCrew = ({db,workspace:{id:wid}}:Context,client:string)=>Promise.all([db.rpc('time_account_members',{wid,account:client}),
  db.from('workspace_departments').select('code,name').eq('workspace_id',wid)])

function AssignedPeople({wid,record:{id:client,name,status,manager,people:all=0,canManage},crew:[members,departments],names,back}:{
  wid:string;record:ClientRecord;crew:Crew;names?:{id:string;name:string}[];back:string
}) {
  const error = members.error ?? departments.error
  if (error || !departments.data) return <LoadFailure what="Assigned people" error={error} from="Assigned people"/>
  const people = assignable.parse(members.data)
  const known = new Map(names?.map(({id,name})=>[id,name])), department = new Map(departments.data.map(({code,name})=>[code,name]))
  const assigned = people.filter(person=>person.assigned).length, others = all-assigned
  return <Panel title="Assigned people" note={assigned+' of '+people.length+' people assigned by hand.'
    +(others>0 ? ' '+others+(others===1 ? ' more person works' : ' more people work')+' for this client through a team.' : '')
    +(status==='ended' && canManage ? ' This client has ended. Set its status to Active before you assign or remove people.' : '')}>
    {people.length ? <FixedTable label="Assigned people">
      <thead><tr><th scope="col">Person</th><th scope="col" className="max-sm:hidden!">Department</th><th className={directory.manage} scope="col">Assignment</th></tr></thead>
      <tbody>{people.map(person=>{
        const email = person.email ?? 'Workspace member', label = known.get(person.id) ?? email
        // The account manager is always assigned, so another one has to be chosen first. The people of an ended client stay as they are.
        const canChange = canManage && status!=='ended' && person.id!==manager?.id
        return <tr key={person.id} id={'person-'+person.id}>
          <th scope="row" className="max-sm:wrap-anywhere"><bdi>{label}</bdi>{label!==email && <small><bdi>{email}</bdi></small>}
            {person.team && <small>Through team <bdi>{person.team}</bdi></small>}</th>
          <td className="max-sm:hidden!">{person.department ? department.get(person.department) ?? person.department : 'No department'}</td>
          <td className={directory.manage}><div className={directory.actions}>
            {(person.assigned || !person.team) && <span className={'badge normal-case!'+(person.assigned ? ' badge-green' : '')+(canChange ? ' max-sm:hidden!' : '')}>{person.id===manager?.id ? 'Account manager' : person.assigned ? 'Assigned' : 'Not assigned'}</span>}
            {canChange && <form action={assignClient.bind(null,wid,client,back)} aria-label={'Assignment of '+label}>
              <input type="hidden" name="member" value={person.id}/>
              {person.assigned ? <ConfirmAction label="Remove" title="Remove from client" accessibleLabel={'Remove '+label} name="assigned" value="no"
                description={<>Remove <bdi>{label}</bdi> from <bdi>{name}</bdi>? People in one of its teams keep their access.</>}/>
                : <Submit secondary name="assigned" value="yes">Assign</Submit>}
            </form>}
          </div></td>
        </tr>
      })}</tbody></FixedTable> : <Empty title="No one to assign">Nobody in this workspace can work on clients yet.</Empty>}
  </Panel>
}
