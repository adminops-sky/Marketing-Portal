import { redirect } from 'next/navigation'
import { workspaceEntry } from '@/modules/workspace/session'

/** A short address for the CRM. The start page explains what is wrong when there is no workspace to open. */
export default async function Crm() {
  const { id } = await workspaceEntry()
  redirect(id ? '/w/' + id + '/crm' : '/')
}
