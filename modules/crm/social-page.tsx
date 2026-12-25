import { canonicalAppOrigin } from '@/lib/config'
import { crmMetaApp } from './meta-app'
import { MetaControls } from './meta-controls'
import { configured } from './meta-events'
import type { WorkspaceSession } from './access'
import { portalConnections } from './meta-connections'
import { ChannelControls } from './channel-controls'
import { SocialControls } from './social-controls'
import type { Source } from './social-types'

export async function SocialPage({wid,db,review,platform}:{platform:boolean;wid:string;db:WorkspaceSession['db'];review:boolean}) {
  const [{data,error},meta,app]=await Promise.all([
    db.rpc('crm_social',{wid,cmd:{kind:review?'review':'data'}}),
    review ? null : db.rpc('crm_meta_status',{wid}),
    review ? null : crmMetaApp(),
  ])
  if (error||!data) {
    console.warn('CRM social lookup failed',{code:error?.code})
    const message=error?.code==='42501'?'Social sources require workspace administrator access.':
      error?.code==='PGRST202'?'Social source setup is incomplete. The database needs the CRM social capture migration.':
        'Social sources are temporarily unavailable. Refresh to try again.'
    return <p role="alert">{message}</p>
  }
  let accounts:Source[]=[]
  let invalid=false
  try {
    if (meta?.data) {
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
    {!review && (meta?.data ? <MetaControls key={wid} status={meta.data} callback={(origin ?? '')+'/api/crm/social/meta'}
      appId={app?.appId} dedicated={app?.dedicated} canCopy={platform && !!app?.verification && !app.managed}
      {...{wid,storage,webhook,delivery}}/> : <p role="alert">Facebook Page settings are unavailable. Check the Meta connection migration.</p>)}
    {meta?.data && !meta.data.demo && <ChannelControls key={wid+'-channels'} wid={wid} status={meta.data} origin={origin??''}/>}
    <SocialControls key={wid+review} {...{data,wid,review,accounts,invalid}}/>
  </div>
}
