import { LoadFailure } from '@/components/load-failure'
import { requireWorkspace } from '@/modules/workspace/session'
import { approvedNumbers } from './meta-connections'
import { WhatsAppControls } from './whatsapp-controls'

export type WhatsAppData = {
  mode:'manual'|'required'|'automatic'
  numbers:{id:string; label?:string|null; sent:boolean; reply:boolean}[]
  reviews:{
    id:string; number:string; outcome:'Sent'|'Reply'; at:string
    candidates:{id:string; label:string; reports:{id:string; at:string}[]}[]
  }[]
  health?:Record<string,{last:string;pending:number}>
  phone?:string
}

export async function WhatsappSettings({wid}:{wid:string}) {
  const {db}=await requireWorkspace(wid)
  const [{data,error},meta]=await Promise.all([db.rpc('crm_wa',{wid,cmd:{kind:'data'}}),db.rpc('crm_meta_status',{wid})])
  if (error || !data || !meta.data) return <LoadFailure what="WhatsApp settings" from="CRM WhatsApp" error={error ?? meta.error}/>
  let numbers:WhatsAppData['numbers']
  try {
    numbers=approvedNumbers(wid,meta.data).map(id=>({
      ...(data.numbers.find(n=>n.id===id) ?? {id,sent:false,reply:false}),
      label:meta.data.accounts?.find(a=>a.provider==='whatsapp' && a.account===id)?.label,
    }))
  } catch {return <p role="alert">Check for conflicting business numbers in Social sources.</p>}
  return <WhatsAppControls key={wid} wid={wid} data={{...data,numbers}}/>
}
