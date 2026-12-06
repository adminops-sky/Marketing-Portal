import { CalendarDays, Download, Plus } from 'lucide-react'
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
import { campaigns, projects, type Campaign } from './data'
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

export async function Campaigns({ctx,page:rawPage}: {ctx:Awaited<ReturnType<typeof requireWorkspace>>;page?:unknown}) {
  const page = typeof rawPage==='string' && /^\d{1,5}$/.test(rawPage) ? Math.max(1,Number(rawPage)) : 1
  const size = 18
  const wid = ctx.workspace.id
  const [result,projectRows] = await Promise.all([campaigns(ctx,page,size),ctx.features.includes('projects') ? projects(ctx) : []])
  const path = workspaceViewPath(wid,'campaigns')
  const names = new Map(projectRows.map(project=>[project.id,project.name]))
  const canManage = ctx.sectionLevels.campaigns!=='view' && campaignManagers.includes(ctx.role)
  const canImport = ctx.sectionLevels.campaigns!=='view' && sourceAdmins.includes(ctx.role) && ctx.features.includes('portfolio') && projectRows.length>0
  const create = canManage && projectRows.length>0
  return <>
    <PageHeading title="Campaigns" description="Plan campaigns, edit their details, and track their status by project."
      action={create && <div className="overview-actions">
        {canImport && <DetailSheet title="Import Meta campaigns" description="Choose where to save campaigns from your company’s Meta ad account."
          label={<><Download aria-hidden="true"/>Import from Meta</>}>
          <form action={importCampaignsFromMeta.bind(null,wid)} className="form-grid single">
            <ProjectField items={projectRows}/>
            <Field label="Meta ad account ID"><Input name="account" required maxLength={36} placeholder="act_123456"/></Field>
            <Field label="Marketing API access token"><Input type="password" name="token" maxLength={8192} autoComplete="off"/></Field>
            <p className="text-xs text-muted-foreground">Leave the token blank to use your connected Facebook User authorization with ads_read.</p>
            <div className="form-actions"><Submit>Import campaigns</Submit></div>
          </form>
        </DetailSheet>}
        <DetailSheet title="Add campaign" description="Link the campaign to a project and set dates when you have them."
          label={<><Plus aria-hidden="true"/>Add campaign</>} primary>
          <form action={workspaceAction.bind(null,wid,'campaign')} className="form-grid single">
            <ProjectField items={projectRows}/><CampaignFields/>
            <div className="form-actions"><Submit>Add campaign</Submit></div>
          </form>
        </DetailSheet>
      </div>}/>
    <div id="campaign-list">
      {result.rows.length ? <div className="card-grid">{result.rows.map(campaign=>{
        const change = changeCampaign.bind(null,wid,campaign.id,page)
        return <article id={'campaign-'+campaign.id} className="panel item-panel campaign-card" key={campaign.id}>
          <header><div><p>{names.get(campaign.project_id) ?? 'Project'}</p><h2 dir="auto">{campaign.name}</h2></div>
            <span className={campaign.status==='active'?'badge badge-green':'badge'}>{labels[campaign.status] ?? campaign.status}</span>
          </header>
          {campaign.objective && <p dir="auto">{campaign.objective}</p>}
          {campaign.meta_campaign_id && <p>Imported from Meta</p>}
          {campaign.ai_category && campaign.ai_category_provider && <p><span className="badge">{campaign.ai_category}</span> · {classificationProviderNames[campaign.ai_category_provider]}</p>}
          <div className="item-meta"><CalendarDays size={15} aria-hidden="true"/><span>{campaign.starts_on ?? 'Start open'} – {campaign.ends_on ?? 'End open'}</span></div>
          {canManage && <div className="campaign-actions">
            <DetailSheet title="Edit campaign" description={campaign.name} label="Edit" accessibleLabel={'Edit '+campaign.name}>
              <form action={change} className="form-grid single">
                <input type="hidden" name="operation" value="edit"/>
                <CampaignFields campaign={campaign}/><div className="form-actions"><Submit>Save campaign</Submit></div>
              </form>
            </DetailSheet>
            {(campaign.status==='planned' || campaign.status==='active') && <form action={change}>
              {campaign.status==='planned' && <Submit secondary name="operation" value="start">Start campaign</Submit>}
              <Submit secondary name="operation" value="stop">Stop campaign</Submit>
            </form>}
            {ctx.sectionLevels.campaigns!=='view' && result.categoriesReady && <form action={classifyWorkRecord.bind(null,wid,'campaign',campaign.id,{page:String(page)})}>
              <Submit secondary>{campaign.ai_category ? 'Reclassify with AI' : 'Classify with AI'}</Submit>
            </form>}
          </div>}
        </article>
      })}</div> : <section className="panel"><Empty title="No campaigns on this page">{result.total?'Choose another page.':'Add a campaign under an existing project.'}</Empty></section>}
      <Pagination label="Campaign pages" page={page} total={result.total} size={size} href={n=>path+'?page='+n+'#campaign-list'}/>
    </div>
  </>
}
