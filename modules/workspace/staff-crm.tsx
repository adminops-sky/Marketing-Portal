import Link from 'next/link'
import { CrmSummary } from '@/modules/crm/disclosure'
import { cache } from 'react'
import { ShieldCheck } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { LoadFailure } from '@/components/load-failure'
import type { LoadError } from '@/lib/load-problem'
import { crmAccess, type WorkspaceSession } from '@/modules/crm/access'
import { CrmSettings } from '@/modules/crm/settings'
import { crmStaffAccess, scopes } from '@/modules/crm/staff-access'
import { workspaceViewPath } from './navigation'

export const staffCrm=cache(async (ctx:WorkspaceSession)=>{
  if (ctx.sectionLevels.staff!=='full' || !ctx.features.includes('staff')) return null
  const access=await crmAccess(ctx)
  if (access.problem) return {unavailable:true,error:access.problem} as const
  if (!access.pages.includes('crmAccess')) return null
  const {data,error}=await ctx.db.rpc('crm_settings',{wid:ctx.workspace.id})
  if (error || !data) return {unavailable:true,error} as const
  return {unavailable:false, data, roster:crmStaffAccess(data,ctx.user)} as const
})

export function CrmUnavailable({error}:{error:LoadError}) {
  return <LoadFailure what="CRM permissions" from="Staff CRM permissions" error={error}/>
}

export async function StaffCrmEditor({ctx,member}:{ctx:WorkspaceSession;member:string}) {
  const crm=await staffCrm(ctx)
  if (crm?.unavailable) return <CrmUnavailable error={crm.error}/>
  const access=crm?.roster.get(member)
  if (!crm || !access) return null
  const wid=ctx.workspace.id
  return <section className="panel scroll-mt-24" id="crm-access" aria-labelledby="crm-access-heading">
    <header className="panel-header flex-wrap">
      <div><h2 id="crm-access-heading">CRM role and teams</h2>
        <p>The CRM role is separate from the workspace role. Teams decide which leads a Manager or Team Leader sees besides their own.</p></div>
      <Link href={workspaceViewPath(wid,'crmTeams')} className={buttonVariants({variant:'outline',size:'sm'})}>Manage teams</Link>
    </header>
    <CrmSettings key={member} wid={wid} user={ctx.user} page="crmAccess" member={access.member}
      data={{...crm.data,members:[]}}/>
  </section>
}

export async function WorkspaceCrmRoles({ctx}:{ctx:WorkspaceSession}) {
  const crm=await staffCrm(ctx)
  if (!crm) return null
  if (crm.unavailable) return <CrmUnavailable error={crm.error}/>
  const wid=ctx.workspace.id
  const data={...crm.data,history:[]}
  const assigned=new Map<string,number>()
  for (const member of data.members) if (member.code) assigned.set(member.code,(assigned.get(member.code)??0)+1)
  return <section className="panel scroll-mt-24" id="crm-roles" aria-labelledby="crm-roles-heading">
    <header className="panel-header flex-wrap gap-3">
      <div>
        <h2 id="crm-roles-heading">CRM roles</h2>
        <p>A CRM role is separate from the workspace role. Owners and Admins have full CRM access.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link className={buttonVariants({variant:'outline',size:'sm'})} href={workspaceViewPath(wid,'crmTeams')}>Teams</Link>
        <Link className={buttonVariants({variant:'outline',size:'sm'})} href={workspaceViewPath(wid,'crmAccess')}>Assign CRM access</Link>
      </div>
    </header>
    <details className="border-t">
      <CrmSummary icon={<ShieldCheck/>} meta={data.roles.length+' roles'}>CRM role builder</CrmSummary>
      <ul className="grid divide-y border-t text-sm">
        {data.roles.map(role=>{
          const count=assigned.get(role.code)??0
          return <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2" key={role.code}>
            <strong className="min-w-0 flex-1 basis-48 wrap-anywhere"><bdi>{role.name}</bdi></strong>
            <span className="text-muted-foreground">{scopes[role.scope]}</span>
            <span className="tabular-nums">{count} assigned</span>
          </li>
        })}
      </ul>
      <CrmSettings wid={wid} user={ctx.user} page="crmRoles" data={data}/>
    </details>
  </section>
}
