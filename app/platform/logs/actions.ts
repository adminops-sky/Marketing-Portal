'use server'

import { revalidatePath } from 'next/cache'
import { notFound, redirect } from 'next/navigation'
import { eachRecord, type BulkRow } from '@/lib/bulk'
import { sizeParam } from '@/lib/page-size'
import { authenticated } from '@/lib/supabase'
import { platformNavigationRole } from '@/modules/workspace/session'

type Filters = { category:string; person:string; from?:string; to?:string; size:number }

async function changeVisibility(event:number|null, removed:boolean) {
  const [{db},role] = await Promise.all([authenticated(),platformNavigationRole()])
  if (!role || (event===null ? role!=='super-admin' : !Number.isSafeInteger(event) || event<1)) return 'permission'
  const {error} = await db.rpc('set_platform_user_log_visibility',{target_event:event,next_removed:removed})
  if (error?.code==='42501') return 'permission'
  if (error?.code==='PT429') return 'rate'
  if (error) {
    console.warn('User log visibility could not change',{code:error.code})
    return 'error'
  }
  revalidatePath('/platform/logs')
  return removed ? event===null ? 'cleared' : 'removed' : 'restored'
}

function logPath({category,person,from,to,size}:Filters, removed:boolean, notice:string) {
  const params = new URLSearchParams({ notice,...sizeParam(size) })
  if (category!=='all') params.set('category',category)
  if (person) params.set('q',person)
  if (from) params.set('from',from)
  if (to) params.set('to',to)
  if (removed) params.set('view','removed')
  return '/platform/logs?'+params.toString()
}

export async function removeUserLogs(event:number|null, filters:Filters, _state:string, form:FormData) {
  if (form.get('confirmation') !== (event===null ? 'all' : String(event))) return 'Confirm which log entries to remove.'
  const result = await changeVisibility(event,true)
  if (result==='permission') return 'You no longer have access to these logs.'
  if (result==='rate') return 'Too many log changes. Wait a minute and try again.'
  if (result==='error') return 'The logs could not be removed. Try again.'
  redirect(logPath(filters,false,result))
}

export async function restoreUserLog(event:number, filters:Filters) {
  redirect(logPath(filters,true,await changeVisibility(event,false)))
}

export async function changeUserLogs(removed:boolean, rows:BulkRow[]) {
  const [{db},role] = await Promise.all([authenticated(),platformNavigationRole()])
  if (!role) notFound()
  const result = await eachRecord(rows,async ({id})=>
    (await db.rpc('set_platform_user_log_visibility',{target_event:Number(id),next_removed:removed})).error?.code)
  revalidatePath('/platform/logs')
  return result
}
