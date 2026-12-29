'use server'

import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { z } from 'zod'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { requireWorkspace } from '@/modules/workspace/session'
import { collectQueuedPage } from './web-collection'

const change = z.object({
  source: z.uuid(),
  decision: z.enum(['review_required','approved','disabled']),
  rights: z.string().trim().max(500),
})

const approvalOutcomes: Record<string,string> = {
  queued: 'Source approved. Collection requested.',
  missing_key: 'Source approved. Save a provider key to collect.',
  daily_limit: 'Source approved. Nothing was collected, because the daily limit is used up, held by other runs or set to 0.',
  monthly_limit: 'Source approved. Nothing was collected, because this month’s credits are used up, or the client is paused or has ended.',
  cooldown: 'Source approved. The provider is in cooldown.',
  busy: 'Source approved. A collection is already pending for this source.',
}

export async function saveSourceEligibility(wid: string, source: string, _: { ok:boolean; message:string } | null, form: FormData) {
  const { db, role, listeningWrite } = await requireWorkspace(wid)
  if (!sourceAdmins.includes(role) || !listeningWrite) return { ok:false, message:'You do not have permission to review this source.' }

  const input = change.safeParse({ source, decision:form.get('decision'), rights:form.get('rights') })
  if (!input.success) {
    return { ok:false, message:'Choose an eligibility status or enter a note of up to 500 characters.' }
  }
  const { data, error } = await db.rpc('save_source_review',{
    wid, sid:input.data.source, decision:input.data.decision, rights:input.data.rights,
  })
  if (error?.code==='42501') return { ok:false, message:'You do not have permission to review this source.' }
  if (error?.code==='P0002') return { ok:false, message:'This source is no longer available.' }
  if (error?.code==='PT429') return { ok:false, message:'Too many changes. Try again in a minute.' }
  const saved = data?.[0]
  if (error || !saved) return { ok:false, message:'The source review could not be saved. Try again.' }

  const run = saved.run_id
  if (run) after(async () => { await collectQueuedPage(wid,run) })

  revalidatePath('/w/'+wid,'layout')
  return { ok:true, message:approvalOutcomes[saved.outcome] ?? 'Source review saved.' }
}
