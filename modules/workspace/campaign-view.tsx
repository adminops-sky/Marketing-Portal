import Link from 'next/link'
import { formatPortalDate } from '@/lib/portal-time'
import { DirectoryFilters, directoryFilters, type DirectoryQuery } from './directory-filters'
import styles from './directory.module.css'
import { CalendarDays, Download, Pencil, Plus } from 'lucide-react'
import { Field, Empty } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { Pagination } from '@/components/pagination'
import { Submit } from '@/components/submit'
import { DatePickerField } from '@/components/ui/date-picker'
import { Input } from '@/components/ui/input'
import { classifyWorkRecord } from '@/modules/listening/work-classification-actions'
import { classificationProviderNames } from '@/modules/listening/work-classification'
import { changeCampaign, importCampaignsFromMeta } from './campaign-actions'
import { campaignManagers, sourceAdmins } from './contracts'
import { campaigns, projectNames, projects, type Campaign } from './data'
import { DetailSheet } from './detail-sheet'
import { workspaceAction } from './actions'
import { workspaceViewPath } from './navigation'
import type { requireWorkspace } from './session'
import { ProjectField } from './work-views'

const labels:Record<string,string> = {planned:'Planned',active:'Active',finished:'Stopped',archived:'Archived'}

function CampaignFields({campaign}: {campaign?:Campaign}) {
  return <>
    <Field label="Campaign name"><Input name="name" required maxLength={100} defaultValue={campaign?.name}/></Field>
    <DatePickerField label="Start date" name="starts_on" defaultValue={campaign?.starts_on ?? ''}/>
    <DatePickerField label="End date" name="ends_on" defaultValue={campaign?.ends_on ?? ''}/>
    <Field label="Objective"><textarea name="objective" maxLength={1000} rows={3} defaultValue={campaign?.objective}/></Field>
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

export async function Campaigns({ctx,query}: {ctx:Awaited<ReturnType<typeof requireWorkspace>>;query:DirectoryQuery}) {
  const filters=directoryFilters(query,labels)
  const canManage=ctx.sectionLevels.campaigns!=='view' && campaignManagers.includes(ctx.role)
  const size = 18
  const wid = ctx.workspace.id
  const [result,projectRows] = await Promise.all([campaigns(ctx,query.page,size,filters.q,filters.status),canManage && ctx.features.includes('projects') ? projects(ctx) : []])
  const path = workspaceViewPath(wid,'campaigns')
  const names = await projectNames(ctx,result.rows.map(row=>row.project_id),projectRows)
  const {page}=result
  const params={...filters.params,page:String(page)}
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
    <section id="campaign-list" className={'panel '+styles.panel} aria-label="Campaign directory">
      <DirectoryFilters path={path} kind="Campaign" statuses={labels} {...filters}/>
      {result.rows.length ? <table className={styles.records} role="table" aria-label="Campaigns">
        <thead role="rowgroup"><tr role="row">
          <th role="columnheader" scope="col">Campaign</th>
          <th role="columnheader" scope="col">Project</th>
          <th role="columnheader" scope="col">Schedule</th>
          <th role="columnheader" scope="col">Status</th>
          {canManage && <th role="columnheader" scope="col" className={styles.end}>Manage</th>}
        </tr></thead>
        <tbody role="rowgroup">{result.rows.map(campaign=>{
          const change=changeCampaign.bind(null,wid,campaign.id,params)
          const project=names.get(campaign.project_id)
          return <tr role="row" id={'campaign-'+campaign.id} key={campaign.id}>
            <th role="rowheader" scope="row" className={styles.campaign}>
              <bdi>{campaign.name}</bdi>
              {campaign.objective && <small dir="auto">{campaign.objective}</small>}
              {campaign.meta_campaign_id && <small>Imported from Meta</small>}
              {campaign.ai_category && campaign.ai_category_provider && <small><bdi>{campaign.ai_category}</bdi> ({classificationProviderNames[campaign.ai_category_provider]})</small>}
            </th>
            <td role="cell"><span className={styles.label} aria-hidden="true">Project</span>
              {project ? <Link prefetch={false} href={workspaceViewPath(wid,'projects')+'?project='+campaign.project_id}><bdi>{project}</bdi></Link> : 'Unavailable'}
            </td>
            <td role="cell"><CampaignDates {...campaign}/></td>
            <td role="cell"><span className={campaign.status==='active'?'badge badge-green':'badge'}>{labels[campaign.status] ?? campaign.status}</span></td>
            {canManage && <td role="cell" className={styles.manage}><div className={styles.actions}>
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
              {result.categoriesReady && <form action={classifyWorkRecord.bind(null,wid,'campaign',campaign.id,params)} aria-label={'Classification for '+campaign.name}>
                <Submit secondary>{campaign.ai_category ? 'Reclassify with AI' : 'Classify with AI'}</Submit>
              </form>}
            </div></td>}
          </tr>
        })}</tbody>
      </table> : filters.q||filters.status ? <Empty title="No matching campaigns">Change the name or status, or clear the filters.</Empty>
        : <Empty title="No campaigns on this page">{create ? 'Add a campaign under an existing project.' :
          canManage && ctx.features.includes('projects') ? 'A project is needed before you can add a campaign.' : 'Campaigns will appear here when your team adds them.'}</Empty>}
      {result.total>size && <Pagination label="Campaign pages" page={page} total={result.total} size={size}
        href={n=>path+'?'+new URLSearchParams({...filters.params,page:String(n)})+'#campaign-list'}/>}
    </section>
  </>
}
