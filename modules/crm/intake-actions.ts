'use server'

import { revalidatePath } from 'next/cache'
import { requireWorkspace } from '@/modules/workspace/session'
import { tooMany } from './access'
import type { IntakeResult } from './intake-types'

export async function intakeAction(wid:string,cmd:Record<string,unknown>):Promise<{error?:string;result?:IntakeResult}> {
  const {db}=await requireWorkspace(wid)
  if (cmd.kind==='data') return {error:'Use the CRM page to read these records.'}
  const {data,error}=await db.rpc('crm_intake',{wid,cmd})
  if (error) {
    if (error.code==='PT429') return {error:tooMany}
    if (error.code==='23505' && cmd.kind==='source') return {error:'This source and account are already registered.'}
    if (error.code==='PT409') return {error:'This request has changed. Refresh to check the latest decision.'}
    if (error.code==='42501') return {error:'Access denied. Check your CRM permissions and team.'}
    if (error.code==='23514' && !error.message.includes('constraint') && error.message!=='check_violation') return {error:error.message}
    return {error:'Could not save. Check the details and try again.'}
  }
  if (cmd.kind!=='preview' && !cmd.more) revalidatePath('/w/'+wid,'layout')
  return {result:data as IntakeResult}
}
