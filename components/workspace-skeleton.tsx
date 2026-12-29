import { isCrmPage, type CrmPage } from '@/modules/crm/pages'
import { Skeleton } from '@/components/ui/skeleton'
import { workspaceViewName, type WorkspaceView } from '@/modules/workspace/navigation'
import type { Role } from '@/modules/workspace/contracts'

type Shape = 'summary' | 'form' | 'cards' | 'table' | 'filters'
const layouts: Record<Exclude<WorkspaceView, CrmPage>, Shape[]> = {
  crm:['filters','table'], overview:['summary','table'], portfolio:['summary','table'], listening:['summary','cards'],
  signals:['filters','table'], sources:['filters','table'], businesses:['filters','table'], competitors:['filters','table'],
  watch:['table'], reports:['cards'], googleReports:['filters','summary','table'], operations:['cards'], projects:['table'], tasks:['filters','table'],
  campaigns:['filters','table'], time:['form','summary','table'], accounts:['filters','table'], assets:['table'],
  integrations:['table','table'], team:['filters','table'], staff:['filters','table'], departments:['table'], roles:['table'], profile:['form','form'],
}

export function WorkspaceSkeleton({ view, role }: { view: WorkspaceView; role: Role }) {
  const name = workspaceViewName(view,role)
  return <div className="tab-skeleton" role="status" aria-label={'Loading '+name} aria-busy="true">
    <p className="loading-title" aria-hidden="true">{name}</p>
    {layouts[view==='crmOverview' ? 'overview' : isCrmPage(view) ? 'crm' : view].map((shape,index)=>{
      if (shape==='summary' || shape==='cards') return <div key={index} aria-hidden="true" className={shape==='summary'?'metrics':'card-grid'}>
        {Array.from({length:shape==='summary'?4:3},(_,i)=><Skeleton key={i} className={shape==='summary'?'h-24':'h-36'}/>)}
      </div>
      if (shape==='filters') return <Skeleton key={index} className="h-16 w-full" aria-hidden="true"/>
      return <div key={index} aria-hidden="true" className={'panel loading-block '+(shape==='form'?'profile-panel':'')}>
        <Skeleton className="h-5 w-32"/>
        {Array.from({length:shape==='form'?2:4},(_,i)=><Skeleton key={i} className={shape==='form'?'h-11 w-5/6':'h-9 w-full'}/>)}
      </div>
    })}
  </div>
}
