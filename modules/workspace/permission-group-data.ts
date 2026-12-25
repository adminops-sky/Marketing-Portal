import 'server-only'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { database } from '@/lib/supabase'
import type { PermissionGroup } from '@/lib/access-contracts'

export type PermissionGroupFailure =
  | { status: 'forbidden' | 'schema' | 'session' }
  | { status: 'failed'; reference: string }

type PermissionGroupRead = { status: 'ready'; groups: PermissionGroup[] } | PermissionGroupFailure

const catalog = z.array(z.object({
  id: z.uuid(), name: z.string(), purpose: z.string(),
  revision: z.number().int().positive(), member_count: z.number().int().nonnegative(),
  archived: z.boolean(), assigned: z.boolean(),
  entries: z.record(z.string(), z.object({
    level: z.enum(['deny', 'view', 'editor', 'full']),
    blocked: z.array(z.string()),
  })),
}))

export async function readPermissionGroups(db: Awaited<ReturnType<typeof database>>, wid: string, member: string | null = null): Promise<PermissionGroupRead> {
  const { data, error, status } = await db.rpc('workspace_permission_groups', { wid, member })
    .abortSignal(AbortSignal.timeout(5000))
  if (status === 401 || ['PGRST301','PGRST302','PGRST303'].includes(error?.code ?? '')) return { status: 'session' }
  if (status === 403 || error?.code === '42501') return { status: 'forbidden' }
  if (['PGRST202','42883','42P01','42703'].includes(error?.code ?? '')) return { status: 'schema' }
  const parsed = catalog.safeParse(data)
  if (!error && parsed.success) return { status: 'ready', groups: parsed.data }
  const reference = randomUUID().slice(0, 8)
  console.error('Permission group catalog lookup failed', { reference, code: error?.code || 'invalid_response' })
  return { status: 'failed', reference }
}
