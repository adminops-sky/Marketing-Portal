'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { requireWorkspace } from '@/modules/workspace/session'

const surfaces = z.enum(['signals', 'competitor', 'crisis'])

export async function removeCollectionHistory(wid: string, id: string|null): Promise<string> {
  const ctx = await requireWorkspace(wid)
  if (!ctx.listeningWrite || ctx.sectionLevels.listening!=='full' || !sourceAdmins.includes(ctx.role)) return 'Full workspace admin access is required to remove collection history.'
  if (id!==null && !z.uuid().safeParse(id).success) return 'Choose a collection run to remove.'
  const {error} = await ctx.db.rpc('remove_collection_history',{wid,rid:id})
  if (error?.code==='PT429') return 'Too many changes. Wait a minute and try again.'
  if (error) return 'Collection history could not be updated. Try again.'
  revalidatePath('/w/'+wid+'/listening/sources')
  return ''
}

export async function removeListeningRecord(wid: string, surface: z.infer<typeof surfaces>, id: string): Promise<string> {
  const ctx = await requireWorkspace(wid)
  if (!ctx.listeningWrite || ctx.sectionLevels.listening !== 'full' || !sourceAdmins.includes(ctx.role)) {
    return 'Full workspace admin access is required to remove this item.'
  }
  if (!surfaces.safeParse(surface).success || !z.uuid().safeParse(id).success) return 'Select a valid item to remove.'

  const { error } = surface === 'crisis'
    ? await ctx.db.rpc('dismiss_crisis_alert', { wid, latest_id: id })
    : await ctx.db.rpc('dismiss_listening_evidence', { wid, sid: id, surface })

  if (error?.code === '42501') return 'You no longer have permission to remove this item.'
  if (error?.code === 'PT429') return 'Too many changes. Wait a few minutes and try again.'
  if (error?.code === 'P0002') return 'This item is no longer available. Refresh the page to see the latest results.'
  if (error && ['PGRST202','42883'].includes(error.code)) return 'Apply the latest database migration to enable removal.'
  if (error) return 'The item could not be removed. Try again.'

  revalidatePath('/w/'+wid,'layout')
  return ''
}
