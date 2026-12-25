'use server'

import { requireWorkspace } from '@/modules/workspace/session'
import { crmAccess } from './access'
import { accounts, readAccount, type ImportFilters } from './import-api'

export async function importConnection(wid:string, filters?:ImportFilters) {
  const ctx = await requireWorkspace(wid)
  const {pages,viewer} = await crmAccess(ctx)
  if (!viewer?.administrator || !pages.includes('crmImports')) return {error:'You do not have access to imports.'}
  try {
    if (!filters) return {accounts:accounts(ctx.workspace.id)}
    const rows = await readAccount(ctx.workspace.id,filters)
    if (!rows.length) return {error:'No records matched the selected filters.'}
    if (rows.length > 100) return {error:'Over 100 records. Narrow the date range or choose one form.'}
    return {rows}
  } catch {
    return {error:'Could not read this connection. Check the account and date range, then retry. No changes were made.'}
  }
}
