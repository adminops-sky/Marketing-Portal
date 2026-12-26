import 'server-only'
import type { Role } from './contracts'
import { workspaceViewPath } from './navigation'
import type { requireWorkspace } from './session'

export const teamDirectoryScopedRoles: readonly Role[] = ['md', 'head', 'manager', 'lead', 'member', 'analyst', 'viewer']

/** `list` is the query of the staff list, so the way back leads to the same rows. */
export function memberProfilePath(wid: string, member: string, from: 'overview' | 'tasks' | 'team' | 'staff', list = '') {
  return workspaceViewPath(wid, 'profile') + '?' + new URLSearchParams([...new URLSearchParams(list), ['member', member], ['from', from]])
}

/** The part of an address that says which rows the staff list shows. */
export function staffListQuery(query: Record<string, string | string[] | undefined>) {
  const list = new URLSearchParams()
  if (typeof query.department === 'string' && /^[A-Z][A-Z0-9]{1,7}$/.test(query.department)) list.set('department', query.department)
  for (const name of ['q', 'page', 'size', 'sort']) {
    const value = query[name]
    if (typeof value === 'string' && value) list.set(name, value.slice(0, 100))
  }
  return list.toString()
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
