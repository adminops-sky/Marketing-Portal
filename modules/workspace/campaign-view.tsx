import { Suspense, type ReactNode } from 'react'
import { BulkBar } from '@/components/bulk-actions'
import { bulkLoading, DataTable, TableFilters, TablePanel, TableSearch, type Column } from '@/components/data-table'
import { LoadFailure } from '@/components/load-failure'
import Link from 'next/link'
import { formatPortalDate } from '@/lib/portal-time'
import { tableState, type TableState } from '@/lib/table-state'
import { directoryFilters, type DirectoryQuery } from './directory-filters'
import styles from './directory.module.css'
import { CalendarDays, Download, Pencil, Plus } from 'lucide-react'
import { Field, Empty } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { Submit } from '@/components/submit'
import { DatePickerField } from '@/components/ui/date-picker'
import { Input } from '@/components/ui/input'
import { FormSelect } from '@/components/ui/filter-select'
import { Textarea } from '@/components/ui/textarea'
import { classifyWorkRecord } from '@/modules/listening/work-classification-actions'
import { classificationProviderNames } from '@/modules/listening/work-classification'
import { changeRecords } from './bulk-changes'
import { changeCampaign, importCampaignsFromMeta } from './campaign-actions'
import { campaignManagers, sourceAdmins } from './contracts'
import { clientChoices } from './client-data'
import { askedClient, campaigns, campaignSorts, projectNames, projects, type Campaign, type Project } from './data'
import { DetailSheet } from './detail-sheet'
import { workspaceAction } from './actions'
import { workspaceViewPath } from './navigation'
import type { requireWorkspace } from './session'
import { ClientFilter, ProjectField } from './work-views'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
const labels:Record<string,string> = {planned:'Planned',active:'Active',finished:'Stopped',archived:'Archived'}

function CampaignFields({campaign}: {campaign?:Campaign}) {
  return <>
    <Field label="Campaign name"><Input name="name" required maxLength={100} defaultValue={campaign?.name}/></Field>
    <DatePickerField label="Start date" name="starts_on" defaultValue={campaign?.starts_on ?? ''}/>
    <DatePickerField label="End date" name="ends_on" defaultValue={campaign?.ends_on ?? ''}/>
    <Field label="Objective"><Textarea name="objective" maxLength={1000} rows={3} defaultValue={campaign?.objective}/></Field>
  </>
}

function CampaignDates({starts_on:start,ends_on:end}:Campaign) {
  if (!start && !end) return <>Dates not set</>
  return <span className={styles.dates}>
    <CalendarDays size={15} aria-hidden="true"/>
    <span>{start ? <time dateTime={start}>{formatPortalDate(start)}</time> : 'Until'}
      {start && end ? ' – ' : ' '}
      {end ? <time dateTime={end}>{formatPortalDate(end)}</time> : 'onward'}</span>
  </span>
}

export async function Campaigns({ctx,query}: {ctx:Context;query:DirectoryQuery}) {
  const {q,status}=directoryFilters(query,labels)
  const client=askedClient(query)
  const canManage=ctx.sectionLevels.campaigns!=='view' && campaignManagers.includes(ctx.role)
  const wid = ctx.workspace.id
  const table=tableState(workspaceViewPath(wid,'campaigns'),query,{sorts:campaignSorts,sort:'-starts_on',filters:{q,status,client}})
  const listing=campaigns(ctx,table,q,status,client)
  const [projectRows,clients]=await Promise.all([canManage && ctx.features.includes('projects') ? projects(ctx) : [],clientChoices(ctx)])
  const canImport = ctx.sectionLevels.campaigns!=='view' && sourceAdmins.includes(ctx.role) && ctx.features.includes('portfolio') && projectRows.length>0
  const create = canManage && projectRows.length>0
  return <>
    <PageHeading title="Campaigns" description="Check campaign schedules and status by project."
      action={create && <div className={styles.tools}>
        {canImport && <DetailSheet title="Import Meta campaigns" description="Choose where to save campaigns from your company’s Meta ad account."
          label={<><Download aria-hidden="true"/>Import from Meta</>}>
          <form action={importCampaignsFromMeta.bind(null,wid)} className="form-grid single">
            <ProjectField wid={wid} items={projectRows}/>
            <Field label="Meta ad account ID"><Input name="account" required maxLength={36} placeholder="act_123456"/></Field>
            <Field label="Marketing API access token"><Input type="password" name="token" maxLength={8192} autoComplete="off"/></Field>
            <p className="text-xs text-muted-foreground">Leave the token blank to use your connected Facebook User authorization with ads_read.</p>
            <div className="form-actions"><Submit>Import campaigns</Submit></div>
          </form>
        </DetailSheet>}
        <DetailSheet title="Add campaign" description="Link the campaign to a project and set dates when you have them."
          label={<><Plus aria-hidden="true"/>Add campaign</>} primary>
          <form action={workspaceAction.bind(null,wid,'campaign')} className="form-grid single">
            <ProjectField wid={wid} items={projectRows}/><CampaignFields/>
            <div className="form-actions"><Submit>Add campaign</Submit></div>
          </form>
        </DetailSheet>
      </div>}/>
    <TablePanel fill id="campaign-list" label="Campaign directory">
      <TableFilters label="Campaign directory" table={table}>
        <TableSearch label="Campaign name" placeholder="Search by campaign name" value={q}/>
        <FormSelect name="status" label="Campaign status" hideLabel defaultValue={status}
          options={[{value:'',label:'All statuses'},...Object.entries(labels).map(([value,label])=>({value,label}))]}/>
        <ClientFilter clients={clients} value={client} hideLabel/>
      </TableFilters>
      <Suspense key={table.href({page:String(table.page)})}
        fallback={<DataTable label="Campaigns" table={table} columns={campaignColumns({canManage})} bulk={canManage ? bulkLoading : undefined}/>}>
        <CampaignRows ctx={ctx} listing={listing} projectRows={projectRows} table={table} canManage={canManage}
          empty={table.clear ? <Empty title="No matching campaigns">Change or clear the filters.</Empty>
            : <Empty title="No campaigns yet">{create ? 'Add a campaign under an existing project.' :
              canManage && ctx.features.includes('projects') ? 'A project is needed before you can add a campaign.' : 'Campaigns will appear here when your team adds them.'}</Empty>}/>
      </Suspense>
    </TablePanel>
  </>
}

async function CampaignRows({ctx,listing,projectRows,table,canManage,empty}:{
  ctx:Context;listing:ReturnType<typeof campaigns>;projectRows:Pick<Project,'id'|'name'>[];table:TableState;canManage:boolean;empty:ReactNode
}) {
  const {rows,total,page,categoriesReady,error}=await listing
  const names=await projectNames(ctx,rows.map(row=>row.project_id),projectRows)
  return <DataTable label="Campaigns" anchor="campaign" rows={rows} total={total} table={{...table,page}} empty={empty}
    failure={error && <LoadFailure what="Campaigns" error={error} from="Campaigns"/>}
    bulk={canManage ? {noun:'campaign',rows:rows.filter(({status})=>status==='planned' || status==='active').map(({id,name})=>({id,name})),bar:<BulkBar actions={[
      {label:'Start',done:'started',run:changeRecords.bind(null,ctx.workspace.id,'startCampaigns')},
      {label:'Stop',done:'stopped',run:changeRecords.bind(null,ctx.workspace.id,'stopCampaigns'),
        confirm:'This marks the campaigns as stopped in the portal. You can’t restart them here.'}]}/>} : undefined}
    columns={campaignColumns({canManage,wid:ctx.workspace.id,names,categoriesReady,back:{...table.params,page:String(page)}})}/>
}

function campaignColumns({canManage,wid='',names,categoriesReady,back={}}:{
  canManage:boolean;wid?:string;names?:Map<string,string>;categoriesReady?:boolean;back?:Record<string,string>
}):Column<Campaign>[] {
  return [
    {label:'Campaign',sort:'name',cell:campaign=><>
      <bdi>{campaign.name}</bdi>
      {campaign.objective && <small dir="auto">{campaign.objective}</small>}
      {campaign.meta_campaign_id && <small>Imported from Meta</small>}
      {campaign.ai_category && campaign.ai_category_provider && <small><bdi>{campaign.ai_category}</bdi> ({classificationProviderNames[campaign.ai_category_provider]})</small>}
    </>},
    {label:'Project',cell:({project_id:id})=>names?.has(id)
      ? <Link prefetch={false} href={workspaceViewPath(wid,'projects')+'?project='+id}><bdi>{names.get(id)}</bdi></Link> : 'Unavailable'},
    {label:'Schedule',sort:'starts_on',cell:campaign=><CampaignDates {...campaign}/>},
    {label:'Status',sort:'status',cell:({status})=><span className={status==='active'?'badge badge-green':'badge'}>{labels[status] ?? status}</span>},
    ...(canManage ? [{label:'Manage',corner:true,cell:(campaign:Campaign)=>{
      const change=changeCampaign.bind(null,wid,campaign.id,back)
      return <div className={styles.actions}>
        <DetailSheet title="Edit campaign" description={campaign.name} label={<><Pencil aria-hidden="true"/>Edit</>} accessibleLabel={'Edit campaign '+campaign.name}>
          <form action={change} className="form-grid single">
            <input type="hidden" name="operation" value="edit"/>
            <CampaignFields campaign={campaign}/><div className="form-actions"><Submit>Save campaign</Submit></div>
          </form>
          {(campaign.status==='planned'||campaign.status==='active') && <form action={change} className={styles.stop}>
            <p>This marks the campaign as stopped in the portal. You can’t restart it here.</p>
            <Submit secondary name="operation" value="stop">Stop campaign</Submit>
          </form>}
        </DetailSheet>
        {campaign.status==='planned' && <form action={change} aria-label={'Start '+campaign.name}>
          <Submit secondary name="operation" value="start">Start campaign</Submit>
        </form>}
        {categoriesReady && <form action={classifyWorkRecord.bind(null,wid,'campaign',campaign.id,back)} aria-label={'Classification for '+campaign.name}>
          <Submit secondary>{campaign.ai_category ? 'Reclassify with AI' : 'Classify with AI'}</Submit>
        </form>}
      </div>
    }}] : []),
  ]
}
