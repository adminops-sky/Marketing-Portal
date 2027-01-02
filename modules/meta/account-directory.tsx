import 'server-only'
import { Submit } from '@/components/submit'
import { Facebook01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { Megaphone } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import type { GraphFailure, listMetaAccounts } from './graph'
import { chooseCompanyAccount } from './actions'
import styles from './portfolio.module.css'

type Directory = Awaited<ReturnType<typeof listMetaAccounts>>
function Choose({wid,id,provider,label}:{wid:string;id:string;provider:string;label:string}) {
  return <form action={chooseCompanyAccount.bind(null,wid)}>
    <input type="hidden" name="network" value={provider}/>
    <input type="hidden" name="account" value={id}/>
    <Submit secondary>Connect {label}</Submit>
  </form>
}

function listingNote(result: { rows: unknown[]; limited: boolean; failure: GraphFailure | null }, empty: string) {
  if (result.rows.length > 0 && (result.limited || result.failure)) return 'Some accounts could not be loaded.'
  if (result.failure === 'access') return 'Meta denied access. Review the permissions for this connection.'
  if (result.failure === 'expired' || result.failure === 'issuer') return 'Reconnect with Facebook to restore access.'
  if (result.failure === 'rate') return 'Meta is limiting requests. Try again in a minute.'
  if (result.failure || result.limited) return 'Meta could not load these accounts. Try again later.'
  return result.rows.length === 0 ? empty : null
}

export function MetaAccountDirectory({wid,directory}:{wid:string;directory:Directory}) {
  const { pages, ads, grants } = directory
  const pageNote = grants?.pages === false && pages.rows.length === 0
    ? 'Grant access to your managed Facebook Pages when reconnecting.'
    : listingNote(pages, 'Meta returned no authorized Facebook Pages.')
  const adsNote = grants?.ads === false && ads.rows.length === 0 && (ads.failure === 'access' || ads.failure === null)
    ? 'Authorize read access to list the ad accounts you can manage.'
    : listingNote(ads, 'Meta returned no authorized ad accounts.')
  const authorizationPath = `/api/auth/meta/login?workspace=${wid}&retry=1`
  const canAddBusiness = grants?.business === false
  const canAddAds = ads.rows.length === 0 && (grants?.ads === false || (grants === null && ads.failure === 'access'))

  return <section className={`panel ${styles.accountPanel}`} id="meta-accounts" aria-labelledby="meta-accounts-title">
    <header className={styles.accountHeader}>
      <h2 id="meta-accounts-title">Authorized Meta accounts</h2>
      <p>Choose each company account separately. Connecting it again renews access.</p>
    </header>
    <section className={styles.accountGroup} aria-labelledby="meta-pages-title">
      <div className={styles.accountTitle}>
        <HugeiconsIcon icon={Facebook01Icon} strokeWidth={2} size={16} aria-hidden="true"/>
        <h3 id="meta-pages-title">Facebook Pages and linked Instagram accounts</h3>
      </div>
      {pages.rows.map(page=><div key={page.id} className={styles.accountActions}>
        <p><bdi>{page.name}</bdi> · {page.id}</p>
        {page.selectable ? <div className={styles.accountChoices}>
          <Choose wid={wid} id={page.id} provider="facebook" label="Page"/>
          {page.instagram && <Choose wid={wid} id={page.instagram.id} provider="instagram"
            label={'Instagram '+(page.instagram.username?'@'+page.instagram.username:page.instagram.id)}/>}
        </div> : <p>Page token unavailable</p>}
      </div>)}
      {pageNote && <p className={styles.accountMessage} role="status">{pageNote}</p>}
      {grants?.instagram === false && <p className={styles.accountMessage}>Grant Instagram access when reconnecting to view linked profiles and their counts.</p>}
      {canAddBusiness && <div className={styles.accountActions}>
        <p>Business-owned Pages may require additional access. Return here after authorization.</p>
        <a className={buttonVariants({ variant: 'outline' })}
          href={authorizationPath + '&business=1' + (grants?.ads ? '&ads=1' : '')}>Include business Pages</a>
      </div>}
    </section>
    <section className={styles.accountGroup} aria-labelledby="meta-ads-title">
      <div className={styles.accountTitle}>
        <Megaphone size={16} aria-hidden="true"/>
        <h3 id="meta-ads-title">Ad accounts</h3>
      </div>
      {ads.rows.map(account=><div key={account.id} className={styles.accountActions}>
        <p><bdi>{account.name||'Ad account'}</bdi> · {account.id}</p>
        <Choose wid={wid} id={account.id} provider="meta_ads" label="ad account"/>
      </div>)}
      {adsNote && <p className={styles.accountMessage} role="status">{adsNote}</p>}
      {canAddAds && <div className={styles.accountActions}>
        <p>Return here after authorization.</p>
        <a className={buttonVariants({ variant: 'outline' })}
          href={authorizationPath + '&ads=1' + (grants?.business ? '&business=1' : '')}>Authorize ad accounts</a>
      </div>}

    </section>
  </section>
}
