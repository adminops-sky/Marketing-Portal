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
