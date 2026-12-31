'use server'

import { revalidatePath } from 'next/cache'
import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { requireWorkspaceFeature } from '@/modules/workspace/session'

/** The person in this place reads the report also without access to its clients. The database still calls them the reviewer. */
export async function assignReportReviewer(workspace:string,report:string,_previous:string,form:FormData) {
  const {db,role}=await requireWorkspaceFeature(workspace,'reports','editor')
  if (!['owner','admin'].includes(role)) return 'Only an Owner or Admin who can edit Reports can share one.'
  if (!z.uuid().safeParse(report).success) notFound()
  const reviewer=z.preprocess(value=>value || null,z.uuid().nullable()).safeParse(form.get('reviewer'))
  if (!reviewer.success) return 'Choose somebody from this workspace.'
  const {error}=await db.rpc('assign_saved_report_reviewer',{wid:workspace,rid:report,reviewer:reviewer.data})
  if (error?.code==='23503') return 'Choose an active workspace member with Reports editing access.'
  if (error) return 'The change could not be saved. Refresh and try again.'
  const path='/w/'+workspace+'/reports/'+report
  revalidatePath(path)
  redirect(path+'?notice=saved')
}
