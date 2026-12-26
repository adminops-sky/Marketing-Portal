import Link from 'next/link'
import { notFound } from 'next/navigation'
import { CrmSummary } from '@/modules/crm/disclosure'
import { ArrowLeft, ArrowUpRight, Eye, ShieldCheck, UserRoundCog } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { LoadFailure } from '@/components/load-failure'
import type { LoadError } from '@/lib/load-problem'
import { PageHeading } from '@/components/page-heading'
import { crmAccess, type WorkspaceSession } from '@/modules/crm/access'
import { CrmSettings } from '@/modules/crm/settings'
import { crmStaffAccess, modes, visibilityFor } from '@/modules/crm/staff-access'
import { workspaceViewPath } from './navigation'

export async function staffCrm(ctx:WorkspaceSession) {
  if (ctx.sectionLevels.staff!=='full' || !ctx.features.includes('staff')) return null
  const access=await crmAccess(ctx)
  if (access.problem) return {unavailable:true,error:access.problem} as const
  if (!access.pages.includes('crmAccess')) return null
  const {data,error}=await ctx.db.rpc('crm_settings',{wid:ctx.workspace.id})
  if (error || !data) return {unavailable:true,error} as const
  return {unavailable:false, data, roster:crmStaffAccess(data,ctx.user)} as const
}

export function CrmUnavailable({error}:{error:LoadError}) {
  return <LoadFailure what="CRM permissions" from="Staff CRM permissions" error={error}/>
}

export async function StaffCrmEditor({ctx,member,back}:{ctx:WorkspaceSession;member:string;back?:string}) {
  const crm=await staffCrm(ctx)
  const backLink=back && <Link className={buttonVariants({variant:'outline',size:'lg'})} href={back}>
    <ArrowLeft aria-hidden/> Back to staff
  </Link>
  if (crm?.unavailable) return <><CrmUnavailable error={crm.error}/>{backLink}</>
  const access=crm?.roster.get(member)
  if (!crm || !access) {
    if (back) notFound()
    return null
  }
  const wid=ctx.workspace.id
  const editor=<CrmSettings key={member} wid={wid} user={ctx.user} page="crmAccess" singleMember
    data={{...crm.data,members:[access.member],history:[]}}/>
  if (!back) return <details className="panel mb-4">
    <CrmSummary icon={<UserRoundCog/>} meta={access.visibility}>CRM access · {access.role}</CrmSummary>
    {editor}
  </details>
  return <>
    <PageHeading title={access.member.name} description="CRM access in this workspace" action={backLink}/>
    {editor}
    <Link href={workspaceViewPath(wid,'roles')+'#crm-roles'} className="quiet-link mt-4 inline-flex">
      Manage CRM roles and visibility
    </Link>
  </>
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
        <h2 id="crm-roles-heading">CRM roles and visibility</h2>
        <p>Assign CRM roles and sales groups independently of portal roles. Admins retain full CRM access.</p>
      </div>
      <Link className={buttonVariants({variant:'outline',size:'sm'})} href={workspaceViewPath(wid,'crmAccess')}>Assign CRM access<ArrowUpRight aria-hidden/></Link>
    </header>
    <details className="border-t">
      <CrmSummary icon={<Eye/>} meta={<span className="badge">{modes[data.mode][0]}</span>}>Agent visibility</CrmSummary>
      <CrmSettings wid={wid} user={ctx.user} page="crmVisibility" data={{...data,members:[]}}/>
    </details>
    <details className="border-t">
      <CrmSummary icon={<ShieldCheck/>} meta={data.roles.length+' roles'}>CRM role builder</CrmSummary>
      <ul className="grid divide-y border-t text-sm">
        {data.roles.map(role=>{
          const count=assigned.get(role.code)??0
          return <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2" key={role.code}>
            <strong className="min-w-0 flex-1 basis-48 wrap-anywhere"><bdi>{role.name}</bdi></strong>
            <span className="text-muted-foreground">{visibilityFor(role,data.mode)}</span>
            <span className="tabular-nums">{count} assigned</span>
          </li>
        })}
      </ul>
      <CrmSettings wid={wid} user={ctx.user} page="crmRoles" data={data}/>
    </details>
  </section>
}
