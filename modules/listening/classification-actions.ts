'use server'

import { notFound, redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { keywordRulesSchema, signalTopics } from './classify'

export async function saveSignalKeywords(wid: string, form: FormData) {
  const { db, role, listeningWrite } = await requireWorkspaceFeature(wid, 'listening')
  if (!listeningWrite || !['owner','admin','manager','analyst'].includes(role)) notFound()
  const path = workspaceViewPath(wid, 'signals')
  const entries = signalTopics.map(topic => {
    const value = form.get(topic)
    const phrases = typeof value === 'string' ? value.split(/[,،\n]/).map(word => word.trim()).filter(Boolean) : []
    return [topic, [...new Set(phrases)]] as const
  })
  const rules = keywordRulesSchema.safeParse(Object.fromEntries(entries))
  if (!rules.success) redirect(path + '?notice=invalid#classification')
  const { error } = await db.rpc('set_signal_keyword_rules', { wid, new_rules: rules.data })
  if (error) redirect(path + '?notice=' + (error.code === 'PT429' ? 'rate' : 'server') + '#classification')
  revalidatePath(path)
  redirect(path + '?notice=saved')
}
