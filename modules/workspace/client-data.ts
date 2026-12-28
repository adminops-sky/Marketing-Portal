import 'server-only'
import { cache } from 'react'
import type { requireWorkspace } from './session'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

const read = cache(async (db:Context['db'],wid:string)=>db.rpc('client_list',{wid}))

/** The clients this person may open, asked once for each page. */
export const clientList = (ctx:Context) => read(ctx.db,ctx.workspace.id)

/** `routed` clients have a team that gets their new leads. */
export type ClientChoice = {id:string;name:string;ended:boolean;routed:boolean}
/** For a "Client" field. Empty when the section is closed, there are no clients, or they did not load: the field then stays away. */
export async function clientChoices(ctx:Context):Promise<ClientChoice[]> {
  if (!ctx.features.includes('accounts')) return []
  const {data,error} = await clientList(ctx)
  if (error) console.warn('Client choices unavailable',{code:error.code})
  return data?.clients.map(({id,name,status,teams})=>({id,name,ended:status==='ended',routed:teams.some(team=>team.leads)})) ?? []
}
