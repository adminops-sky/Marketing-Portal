import type { requireWorkspace } from './session'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export async function reportingLines(ctx:Context,members:string[]) {
  if (!members.length) return new Map<string,string>()
  const {data,error} = await ctx.db.rpc('workspace_reporting_lines',{wid:ctx.workspace.id,members})
  if (error) return null
  return new Map(data.map(row=>[row.member_id,row.supervisor_name
    ? [row.supervisor_name,row.supervisor_role].filter(Boolean).join(' — ') : 'No supervisor assigned']))
}

export async function ReportsTo({ctx,member=ctx.user}:{ctx:Context;member?:string}) {
  if (ctx.platformAdmin && member===ctx.user) return <p className="text-sm text-muted-foreground">Platform level</p>
  const lines = await reportingLines(ctx,[member])
  const supervisor=lines?.get(member)
  if (!supervisor) return null
  return <p className="text-sm text-muted-foreground wrap-anywhere">
    {supervisor==='No supervisor assigned' ? supervisor : <>Reports to <bdi>{supervisor}</bdi></>}
  </p>
}
