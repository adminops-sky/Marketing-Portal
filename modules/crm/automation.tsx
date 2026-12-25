import { revalidatePath } from 'next/cache'
import { requireWorkspace } from '@/modules/workspace/session'
import { AutomationForm } from './automation-form'

export async function Automation({ wid }: { wid:string }) {
  const {db} = await requireWorkspace(wid)
  const {data,error} = await db.rpc('crm_automation',{wid,cmd:{kind:'read'}})
  if (error || !data) return <p role="alert">Could not load follow-up settings. Refresh to check your access.</p>

  async function submitAction(cmd:Record<string,unknown>) {
    'use server'
    const {db} = await requireWorkspace(wid)
    const {data,error} = await db.rpc('crm_automation',{wid,cmd})
    if (error || !data) return error?.code==='PT409' ? 'Settings changed. Refresh before saving again.' :
      'Check the sequence and your workspace access, then try again.'
    if (cmd.kind==='save') revalidatePath('/w/'+wid+'/crm/automation')
    return data
  }
  return <AutomationForm data={data} submitAction={submitAction}/>
}
