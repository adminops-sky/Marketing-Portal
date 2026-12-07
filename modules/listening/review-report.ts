'use server'

import { revalidatePath } from 'next/cache'
import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { requireWorkspaceFeature } from '@/modules/workspace/session'

export async function reviewReport(workspace:string,report:string,draft:string,form:FormData) {
  if (![report,draft].every(id=>z.uuid().safeParse(id).success)) notFound()
  const { db }=await requireWorkspaceFeature(workspace,'reports','editor')
  const path='/w/'+workspace+'/reports/'+report
  const decision=z.enum(['approved','rejected']).safeParse(form.get('decision'))
  if (!decision.success) redirect(path+'?notice=invalid')
  const { error }=await db.rpc('review_report_draft',{wid:workspace,snapshot_id:report,draft_id:draft,decision:decision.data})
  if (error) redirect(path+'?notice='+(error.code==='42501'?'permission':error.code==='P0002'?'state':'server'))
  revalidatePath(path)
  redirect(path+'?notice=saved')
}

export async function assignReportReviewer(workspace:string,report:string,_previous:string,form:FormData) {
  const {db,role}=await requireWorkspaceFeature(workspace,'reports','editor')
  if (!['owner','admin'].includes(role)) return 'Assigning reviewers requires Reports editing access and a workspace admin role.'
  if (!z.uuid().safeParse(report).success) notFound()
  const reviewer=z.preprocess(value=>value || null,z.uuid().nullable()).safeParse(form.get('reviewer'))
  if (!reviewer.success) return 'Choose a reviewer from this workspace.'
  const {error}=await db.rpc('assign_saved_report_reviewer',{wid:workspace,rid:report,reviewer:reviewer.data})
  if (error?.code==='23503') return 'Choose an active workspace member with Reports editing access.'
  if (error) return 'The report assignment could not be saved. Refresh and try again.'
  const path='/w/'+workspace+'/reports/'+report
  revalidatePath(path)
  redirect(path+'?notice=saved')
}
