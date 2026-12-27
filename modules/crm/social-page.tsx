import { LoadFailure } from '@/components/load-failure'
import { canonicalAppOrigin } from '@/lib/config'
import { crmMetaApp } from './meta-app'
import { MetaControls } from './meta-controls'
import { configured } from './meta-events'
import type { WorkspaceSession } from './access'
import { portalConnections } from './meta-connections'
import { ChannelControls } from './channel-controls'
import { SocialControls } from './social-controls'
import type { Source } from './social-types'

export async function SocialPage({wid,db,platform}:{platform:boolean;wid:string;db:WorkspaceSession['db']}) {
  const [{data,error},meta,app]=await Promise.all([
    db.rpc('crm_social',{wid,cmd:{kind:'data'}}),
    db.rpc('crm_meta_status',{wid}),
    crmMetaApp(),
  ])
  if (error || !data) return <LoadFailure what="Social sources" from="CRM social" error={error}/>
  let accounts:Source[]=[]
  let invalid=false
  try {
    if (meta.data) {
      const status=meta.data
      accounts=portalConnections(wid,status).flatMap(({account,channel})=>{
        if (channel==='whatsapp') return []
        const label=channel==='ctwa'||channel==='google'||channel==='tiktok'?
          status.accounts?.find(a=>a.account===account && a.provider===(channel==='ctwa'?'whatsapp':channel))?.label :
          status.pages.find(p=>(channel==='ig_dm'||channel==='ig_comment'?p.instagram:p.account)===account)?.label
        return [{account,channel,label}]
      })
    }
  } catch { invalid=true }
  const origin=canonicalAppOrigin()
  const storage=configured() && !!process.env.SUPABASE_SERVICE_ROLE_KEY
  const webhook=!!(origin?.startsWith('https://') && app?.verification && app.secret)
  const delivery=process.env.CRM_META_CONVERSIONS_ENABLED==='true' && !!process.env.PORTAL_DELIVERY_CRON_SECRET
  return <div className="grid min-w-0 gap-4">
    {meta.data ? <MetaControls key={wid} status={meta.data} callback={(origin ?? '')+'/api/crm/social/meta'}
      appId={app?.appId} dedicated={app?.dedicated} canCopy={platform && !!app?.verification && !app.managed}
      {...{wid,storage,webhook,delivery}}/> : <p role="alert">Facebook Page settings are unavailable. Check the Meta connection migration.</p>}
    {meta.data && !meta.data.demo && <ChannelControls key={wid+'-channels'} wid={wid} status={meta.data} origin={origin??''}/>}
    <SocialControls key={wid+'-rules'} {...{data,wid,accounts,invalid}}/>
  </div>
}
