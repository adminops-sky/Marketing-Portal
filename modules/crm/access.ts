import 'server-only'
import { cache } from 'react'
import type { requireWorkspace } from '@/modules/workspace/session'
import { pagesFor } from './pages'

export type WorkspaceSession = Awaited<ReturnType<typeof requireWorkspace>>

export const crmAccess = cache(async (ctx: WorkspaceSession) => {
  const { data, error } = await ctx.db.rpc('crm_context', { wid: ctx.workspace.id })
  const viewer = error ? null : data
  return { viewer, pages: pagesFor(viewer), unavailable: !!error }
})
