import 'server-only'

import { notFound } from 'next/navigation'
import { requireWorkspaceFeature } from '@/modules/workspace/session'

export async function requireTopicAdmin(wid:string) {
  const ctx = await requireWorkspaceFeature(wid,'staff','full')
  if (ctx.role!=='owner' && ctx.role!=='admin') notFound()
  return ctx
}
