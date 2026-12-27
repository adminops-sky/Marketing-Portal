'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { serviceDatabase } from '@/lib/supabase'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { classifyWork, workClassifierSchema } from './work-classification'

const inputSchema = z.object({text:z.string().trim().min(1),revision:z.string().regex(/^[0-9a-f]{32}$/)})
const errorNotice:Record<string,string> = {PGRST202:'migration',PT429:'rate','42501':'permission'}

export async function classifyWorkRecord(wid:string,kind:'competitor'|'campaign',id:string,filters:Record<string,string>) {
  const ctx = await requireWorkspaceFeature(wid,kind==='competitor' ? 'listening' : 'campaigns','editor')
  // A post can also be classified on its own page, whose address names it.
  const path = workspaceViewPath(wid,kind==='campaign' ? 'campaigns' : filters.id ? 'signals' : 'competitors')
  const finish = (notice:string):never => redirect(path+'?'+new URLSearchParams({...filters,notice}))
  if (!z.uuid().safeParse(id).success) return finish('invalid')
  const args = {wid,record_kind:kind,target_id:id}
  const target = await ctx.db.rpc('begin_ai_category_classification',args)
  if (target.error) return finish(errorNotice[target.error.code] ?? 'categoryUnavailable')
  const item = inputSchema.safeParse(target.data).data
  if (!item) return finish('categoryMissingText')

  const service = serviceDatabase()
  if (!service) return finish('categoryUnavailable')
  const configuration = await service.rpc('worker_signal_classification',{wid})
  if (configuration.error) return finish(errorNotice[configuration.error.code] ?? 'categoryUnavailable')
  const settings = workClassifierSchema.safeParse(configuration.data).data
  if (!settings) return finish('categoryUnavailable')
  const provider = settings.provider
  if (provider==='off') return finish('categorySetup')
  const key = settings.key
  if (!key) return finish('categorySetup')
  const model = provider==='gemini' ? process.env.GEMINI_MODEL : undefined
  const category = (await classifyWork(kind,[{id,text:item.text}],{provider,key,model},settings.competitor_categories)).get(id)
  if (!category) return finish('categoryUnavailable')

  const saved = await service.rpc('finish_ai_category_classification',{
    ...args,actor_id:ctx.user,revision:item.revision,category_name:category,provider_name:provider,
  })
  if (saved.error) return finish(errorNotice[saved.error.code] ?? 'categoryUnavailable')
  if (!saved.data) return finish('state')
  revalidatePath(path)
  finish('categorySaved')
}
