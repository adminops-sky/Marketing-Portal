import 'server-only'
import Link from 'next/link'
import { Submit } from '@/components/submit'
import { Field } from '@/components/fields'
import { Input } from '@/components/ui/input'
import { buttonVariants } from '@/components/ui/button'
import { canonicalAppOrigin } from '@/lib/config'
import { formatPortalTime } from '@/lib/portal-time'
import { saveSocialApp } from '@/modules/meta/actions'
import { managedApp, snapshotSecret } from '@/modules/meta/app-config'
import { metaCallbackUrl } from '@/modules/meta/oauth'
import { tiktokCallback } from '@/modules/meta/tiktok'
import { socialStatus, type SocialAccount } from '@/modules/meta/social-contracts'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import styles from './settings.module.css'

const results:Record<string,string>={
  meta:'Meta app credentials saved. Connect with Facebook to verify access.',
  tiktok:'TikTok app credentials saved. Verify access from the approved HTTPS site.',
  invalid:'Check the app identifier and secret, then confirm the change.',
  managed:'The server manages these credentials. Check the deployment settings.',
  stale:'Another administrator changed the app. Reload before trying again.',
  'in-use':'This app has active grants. Keep the original app identifier when rotating its secret.',
  failed:'Could not save the app credentials. Check access and try again.',
}

export function SocialSettings({wid,platform,metaAppId,writable,revision,tiktokReady,accounts,result,pageStatus,instagramLinked}:{
  wid:string;platform:boolean;metaAppId?:string;writable:boolean;tiktokReady:boolean
  revision:{meta?:string;tiktok?:string};pageStatus?:string;instagramLinked:boolean
  accounts:SocialAccount[]|null;result:unknown
}) {
  const portfolio=workspaceViewPath(wid,'portfolio')
  const origin=canonicalAppOrigin()
  const legacy=pageStatus==='unknown'?'Unavailable':pageStatus==='access'?'Reconnect Page':pageStatus?'Saved Page':'Not connected'
  return <>
    <header className="panel-header flex-wrap">
      <div><h2 id="integration-meta">Social accounts</h2>
        <p>Connect company profiles to view performance in Company Portfolio.</p></div>
      <Link className={buttonVariants({variant:'outline'})} href={portfolio}>Open Company Portfolio</Link>
    </header>
    {typeof result==='string' && Object.hasOwn(results,result) &&
      <p role={result==='meta'||result==='tiktok'?'status':'alert'} className="notice">{results[result]}</p>}
    {!accounts && <p className="notice" role="alert">Account status unavailable. Reload before connecting a profile.</p>}
    <dl className={styles.networks}>
      {(['facebook','instagram','tiktok'] as const).map(network=>{
        const rows=accounts?.filter(row=>!row.demo && row.provider===network)
        const fallback=network==='facebook'?legacy:network==='instagram' && instagramLinked?'Linked to Page':'Not connected'
        return <div key={network}>
          <dt>{network==='facebook'?'Facebook':network==='instagram'?'Instagram':'TikTok'}</dt>
          <dd>{!rows?'Unavailable':!rows.length?fallback:rows.map(row=>
            <Link key={row.id} prefetch={false} href={row.status==='confirm'?portfolio:portfolio+'?account='+row.id}>
              <bdi>{row.display_name}</bdi> · {socialStatus[row.status]??'Status unavailable'}
              {row.last_success_at && <small>Last sync {formatPortalTime(row.last_success_at)} Cairo</small>}
            </Link>)}</dd>
        </div>
      })}
    </dl>
    {platform && <div className={styles.socialSetup}>
      <div>
        <h3>Facebook Login redirect URI</h3>
        {origin ? <>
          <p>Enable Client OAuth Login and Web OAuth Login. Add this exact address to Valid OAuth Redirect URIs.</p>
          <code dir="ltr" className="block select-all text-sm wrap-anywhere">{metaCallbackUrl(origin)}</code>
        </> : <p role="alert">Set APP_URL to the portal address on the server before connecting Facebook.</p>}
        {origin && !metaAppId && managedApp('meta') &&
          <p role="alert">Check the server’s Meta app ID, secret and Graph API version before connecting.</p>}
      </div>
      <a className={buttonVariants({variant:'outline'})} target="_blank" rel="noreferrer"
        href={'https://developers.facebook.com/apps/'+(metaAppId ? metaAppId+'/' : '')}>
        {metaAppId ? 'Meta app '+metaAppId : 'Open Meta apps'}
      </a>
    </div>}
    {platform && !snapshotSecret() && <div className={styles.socialSetup}>
      <div>
        <h3>Scheduled sync is off</h3>
        <p>Set <code>META_SNAPSHOT_CRON_SECRET</code> on the server and configure the scheduler to process queued refreshes.</p>
      </div>
    </div>}
    <div className={styles.socialSetup}>
      <p>{tiktokReady?'Authorize a company profile and confirm it in Company Portfolio.':
        'TikTok Login Kit and Display API need app credentials and an HTTPS callback.'}</p>
      {accounts && tiktokReady && <a className={buttonVariants({variant:'outline'})}
        href={'/api/auth/tiktok/login?workspace='+wid}>Connect TikTok</a>}
    </div>
    {platform && (['meta','tiktok'] as const).map(network=>{
      const meta=network==='meta'
      const name=meta?'Meta':'TikTok'
      const current=revision[network]
      return <details key={network} className={styles.disclosure}>
        <summary>{name} API credentials</summary>
        {!meta && (origin?.startsWith('https:') ?
          <p>Register this callback in the TikTok developer console <code dir="ltr">{origin}{tiktokCallback}</code></p> :
          <p>Configure an HTTPS portal URL before registering the TikTok callback.</p>)}
        {managedApp(network)?<p>Credentials are managed on the server.</p>:
          !writable?<p role="alert">Credential storage is unavailable. Check the server key and database migrations.</p>:
          <form action={saveSocialApp.bind(null,wid,network)}>
            <input type="hidden" name="revision" value={current??''}/>
            <Field label={meta?'Meta app ID':'TikTok client key'}>
              <Input name="app_key" autoComplete="off" required maxLength={meta?32:128}
                pattern={meta?'[0-9]{5,32}':undefined} dir="ltr"/>
            </Field>
            <Field label={meta?'Meta app secret':'TikTok client secret'}>
              <Input type="password" name="app_secret" autoComplete="new-password" minLength={8} maxLength={512} required dir="ltr"/>
            </Field>
            <label className="flex basis-full items-center gap-2"><input type="checkbox" name="confirm" required/>
              {current?'Replace':'Set'} {name} app credentials for all workspaces</label>
            <Submit secondary>Save {name} credentials</Submit>
          </form>}
      </details>
    })}
  </>
}
