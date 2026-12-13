import 'server-only'
import type { Role } from './contracts'
import { workspaceViewPath } from './navigation'
import type { requireWorkspace } from './session'

export const teamDirectoryScopedRoles: readonly Role[] = ['md', 'head', 'manager', 'lead', 'member', 'analyst', 'viewer']

export function memberProfilePath(wid: string, member: string, from: 'overview' | 'tasks' | 'team' | 'staff') {
  return workspaceViewPath(wid, 'profile') + '?' + new URLSearchParams({ member, from })
}

export async function memberProfiles(ctx: Awaited<ReturnType<typeof requireWorkspace>>, memberIds: string[]) {
  const ids = [...new Set(memberIds)]
  const requests = Array.from({ length: Math.ceil(ids.length / 200) }, (_, index) =>
    ctx.db.rpc('workspace_member_profiles', { wid: ctx.workspace.id, member_ids: ids.slice(index * 200, (index + 1) * 200) }))
  const rows = (await Promise.all(requests)).flatMap(({data, error}) => {
    if (error && !['PGRST202','42883'].includes(error.code)) throw new Error('Member profiles are unavailable.')
    return data ?? []
  })
  return new Map(rows.map(row => [row.member_id, row]))
}
