import 'server-only'
import type { ReactNode } from 'react'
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
import { IntegrationRow } from './integration-row'
import { SetupSheet } from './setup-sheet'
import { socialStanding, type Standing } from './standing'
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

export function SocialSettings({wid,platform,metaAppId,writable,revision,tiktokReady,accounts,result,pageStatus,instagramLinked,children}:{
  wid:string;platform:boolean;metaAppId?:string;writable:boolean;tiktokReady:boolean
  revision:{meta?:string;tiktok?:string};pageStatus?:string;instagramLinked:boolean
  accounts:SocialAccount[]|null;result:unknown
  /** How to connect Facebook and Instagram. */
  children:ReactNode
}) {
  const portfolio=workspaceViewPath(wid,'portfolio')
  const origin=canonicalAppOrigin()
  const saved=(network:string)=>accounts?.filter(row=>!row.demo && row.provider===network) ?? null
  const details=(network:string)=>saved(network)?.map(row=>
    <Link key={row.id} prefetch={false} href={row.status==='confirm'?portfolio:portfolio+'?account='+row.id}>
      <bdi>{row.display_name}</bdi> · {socialStatus[row.status]??'Status unavailable'}
      {row.last_success_at && <small>Last sync {formatPortalTime(row.last_success_at)} Cairo</small>}
    </Link>)
  const facebook=socialStanding(saved('facebook'),pageStatus && !['access','unknown'].includes(pageStatus) ? 'Saved Page' : pageStatus)
  const instagram=socialStanding(saved('instagram'),instagramLinked ? 'Linked to Page' : undefined)
  const ads=socialStanding(saved('meta_ads'))
  const tiktok=socialStanding(saved('tiktok'))
  const answer=typeof result==='string' && Object.hasOwn(results,result) &&
    <p role={result==='meta'||result==='tiktok'?'status':'alert'} className="notice">{results[result]}</p>
  const label=(standing:Standing)=>standing.tone==='ok' ? 'Manage' : 'Set up'
  const credentials=(network:'meta'|'tiktok')=>{
      const meta=network==='meta'
      const name=meta?'Meta':'TikTok'
      const current=revision[network]
      return <details className={styles.disclosure}>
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
  }
  return <>
    <header className="panel-header flex-wrap">
      <div><h2 id="integration-meta">Social accounts</h2>
        <p>Connect company profiles to view performance in Company Portfolio.</p></div>
      <Link className={buttonVariants({variant:'outline',size:'lg'})} href={portfolio}>Open Company Portfolio</Link>
    </header>
    {!accounts && <p className="notice" role="alert">Account status unavailable. Reload before connecting a profile.</p>}
    <ul className={styles.rows}>
      <IntegrationRow name="Facebook" about="Page figures and posts" standing={facebook}
        detail={<>{details('facebook')}{platform && !snapshotSecret() && <p>Scheduled sync is off</p>}</>}>
        <SetupSheet name="meta" answer={answer} title="Facebook and Instagram" description="Choose a Facebook Page and its linked Instagram professional profile."
          label={label(facebook)} primary={facebook.tone==='need'}>
          {children}
          {platform && <>
            {credentials('meta')}
            <div className={styles.socialSetup}>
              <div>
                <h3>Facebook Login redirect URI</h3>
                {origin ? <>
                  <p>Enable Client OAuth Login and Web OAuth Login. Add this exact address to Valid OAuth Redirect URIs.</p>
                  <code dir="ltr" className="block select-all text-sm wrap-anywhere">{metaCallbackUrl(origin)}</code>
                </> : <p role="alert">Set APP_URL to the portal address on the server before connecting Facebook.</p>}
                {origin && !metaAppId && managedApp('meta') &&
                  <p role="alert">Check the server’s Meta app ID, secret and Graph API version before connecting.</p>}
              </div>
              <a className={buttonVariants({variant:'outline',size:'lg'})} target="_blank" rel="noreferrer"
                href={'https://developers.facebook.com/apps/'+(metaAppId ? metaAppId+'/' : '')}>
                {metaAppId ? 'Meta app '+metaAppId : 'Open Meta apps'}
              </a>
            </div>
            {!snapshotSecret() && <div className={styles.socialSetup}>
              <div>
                <h3>Scheduled sync is off</h3>
                <p>Set <code>META_SNAPSHOT_CRON_SECRET</code> on the server and configure the scheduler to process queued refreshes.</p>
              </div>
            </div>}
          </>}
        </SetupSheet>
      </IntegrationRow>
      <IntegrationRow name="Instagram" about="Comes with the Facebook Page it is linked to" standing={instagram} detail={details('instagram')}>
        <Link className={buttonVariants({variant:'outline',size:'lg'})} prefetch={false} scroll={false} href="?setup=meta" aria-label={label(instagram)+' Instagram'}>{label(instagram)}</Link>
      </IntegrationRow>
      {/* Ad accounts come with the Facebook login and stop with it, so they show only once one is connected. */}
      {!!saved('meta_ads')?.length && <IntegrationRow name="Meta ads" about="Comes with the Facebook login" standing={ads} detail={details('meta_ads')}>
        <Link className={buttonVariants({variant:'outline',size:'lg'})} prefetch={false} scroll={false} href="?setup=meta" aria-label={label(ads)+' Meta ads'}>{label(ads)}</Link>
      </IntegrationRow>}
      <IntegrationRow name="TikTok" standing={tiktok} detail={details('tiktok')}
        about={tiktokReady?'Authorize a company profile and confirm it in Company Portfolio.':'TikTok Login Kit and Display API need app credentials and an HTTPS callback.'}>
        <SetupSheet name="tiktok" answer={answer} title="TikTok" description="Public videos and follower totals of the company profile."
          label={label(tiktok)} primary={tiktok.tone==='need'}>
          <div className={styles.socialSetup}>
            <p>{tiktokReady?'Authorize a company profile and confirm it in Company Portfolio.':'Waiting for deployment setup. A Super Admin adds the TikTok app first.'}</p>
            {accounts && tiktokReady && <a className={buttonVariants({variant:'outline',size:'lg'})}
              href={'/api/auth/tiktok/login?workspace='+wid}>Connect TikTok</a>}
          </div>
          {platform && credentials('tiktok')}
        </SetupSheet>
      </IntegrationRow>
    </ul>
  </>
}
