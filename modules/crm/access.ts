import 'server-only'
import { cache } from 'react'
import type { Database } from '@/lib/supabase'
import { findsBusinesses, type CrmDestination } from '@/modules/workspace/navigation'
import type { requireWorkspace } from '@/modules/workspace/session'
import { pagesFor } from './pages'

/** The database allows 60 changes a minute for one person in one workspace. */
export const tooMany = 'Too many changes. Wait a minute and try again.'

export type WorkspaceSession = Awaited<ReturnType<typeof requireWorkspace>>

/** Can be sent before the workspace is known. Read the answer through `crmAccess`. */
export const crmRead = cache(async (db: Database, wid: string) => db.rpc('crm_context', { wid }))

export const crmAccess = cache(async (ctx: WorkspaceSession) => {
  const { data, error } = await crmRead(ctx.db, ctx.workspace.id)
  const viewer = error ? null : data
  const pages: CrmDestination[] = pagesFor(viewer)
  if (findsBusinesses(ctx.sectionLevels.listening, viewer)) pages.push('businesses')
  return { viewer, pages, problem: error }
})
