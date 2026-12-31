'use server'

import { revalidatePath } from 'next/cache'
import { requireWorkspace } from '@/modules/workspace/session'
import { tooMany } from './access'
import { portalConnections, retryConnections } from './meta-connections'
import { formSource } from './social-events'
import { receive } from './social-ingest'

export async function changeSocial(wid:string,cmd:Record<string,string>) {
  const {db}=await requireWorkspace(wid)
  try {
    let status:string|undefined
    if (cmd.kind==='retry') {
      const {data}=await db.rpc('crm_social',{wid,cmd:{kind:'review'}})
      const event=data?.events?.find(e=>e.id===cmd.id)
      if (!event || !event.input.fetchFailed) return 'Review changed. Refresh the page.'
      const binding=formSource((await retryConnections(event.account)).filter(b=>b.wid===wid),event.account,event.input.form ?? '',event.channel)
      if (!binding) return 'Reconnect this account before retrying.'
      status=await receive({binding,payload:event.input})
    } else {
      if (cmd.kind==='configure' && cmd.mode!=='off') {
        const {data}=await db.rpc('crm_meta_status',{wid})
        if (!data || !portalConnections(wid,data).some(b=>b.channel===cmd.channel && b.account===cmd.account))
          return 'Check the approved account for this workspace.'
      }
      if (!['configure','accept','dismiss'].includes(cmd.kind)) return 'Unknown change.'
      const {data,error}=await db.rpc('crm_social',{wid,cmd})
      if (error?.code==='PT429') return tooMany
      if (error||!data) return error?.code==='PT409'?'Already reviewed. Refresh to see the latest list.':'Check your access and the supplied details.'
      status=data.status
    }
    revalidatePath('/w/'+wid,'layout')
    if (status==='failed' && cmd.kind==='accept') return 'Check the contact name, the phone number and the interest.'
    if (status==='failed'||status==='duplicate') return 'Check the connection or required fields and retry.'
    if (status==='off') return 'Enable this source before retrying.'
    return {message:status==='saved'?'Capture rule saved.':status==='dismissed'?'Inquiry dismissed.':
      status==='disputed'?'This may be a repeat inquiry. Decide in Needs review.':status==='review'?'Ready for review.':status==='inserted'?'Lead created.':status==='updated'?'The inquiry joined an open lead.':'Existing submission recognized.'}
  } catch {return 'Could not confirm this change. Refresh before retrying.'}
}
