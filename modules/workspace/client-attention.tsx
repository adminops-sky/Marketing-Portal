import Link from 'next/link'
import { LoadFailure } from '@/components/load-failure'
import { dayText } from '@/lib/portal-time'
import { clientList } from './client-data'
import { ClientHealth } from './client-health'
import { healthLevel } from './clients'
import { workspaceViewPath } from './navigation'
import type { requireWorkspace } from './session'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Clients = NonNullable<Awaited<ReturnType<typeof clientList>>['data']>['clients']
const path=(ctx:Context,id:string)=>workspaceViewPath(ctx.workspace.id,'accounts')+'?account='+id

// A paused, ended or internal client has no health.
const managed=(clients:Clients,user:string)=>clients.filter(client=>client.health && client.manager?.id===user)
const needy=(clients:Clients)=>(['risk','watch'] as const).flatMap(level=>clients.filter(client=>healthLevel(client.health)===level))

/** The same clients on one line, for a page that keeps the panel below in a drawer. */
export async function ClientAlert({ctx}:{ctx:Context}) {
  const {data,error}=await clientList(ctx)
  if (error || !data) return <LoadFailure what="Your clients" from="Client attention" error={error}/>
  const rows=needy(managed(data.clients,ctx.user))
  return rows.length>0 && <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
    <strong className="font-semibold">Clients that need attention</strong>
    {rows.slice(0,3).map(({id,name})=><Link key={id} className="underline underline-offset-4" href={path(ctx,id)}><bdi>{name}</bdi></Link>)}
    {rows.length>3 && <span>and {rows.length-3} more</span>}
  </p>
}

/** The clients this person manages that are at risk or on watch. Nothing for someone who manages none. */
export async function ClientAttention({ctx}:{ctx:Context}) {
  const {data,error}=await clientList(ctx)
  if (error || !data) return <LoadFailure what="Your clients" from="Client attention" error={error}/>
  const mine=managed(data.clients,ctx.user)
  if (!mine.length) return null
  const rows=needy(mine)
  return <section className="panel">
    <header className="panel-header"><div><h2>Clients that need attention</h2>{!rows.length && <p>Your clients are fine.</p>}</div></header>
    {rows.length>0 && <ul className="divide-y divide-border border-t">{rows.map(({id,name,health,contractEnd})=>
      <li key={id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-sm wrap-anywhere [&>:is(ul,p)]:col-span-2">
        <Link className="name-link py-1" href={path(ctx,id)}><bdi>{name}</bdi></Link>
        <ClientHealth rules={health} reasons/>
        {contractEnd && !health?.some(({rule})=>rule==='contract') && <p>Contract until {dayText(contractEnd,'UTC')}</p>}
      </li>)}</ul>}
  </section>
}
