import { formatPortalDate } from '@/lib/portal-time'
import 'server-only'
import Link from 'next/link'
import { Facebook, Instagram, Megaphone } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import type { GraphFailure, listMetaAccounts, readMetaAdReport } from './graph'
import { metaPortfolioPath } from './oauth'
import styles from './portfolio.module.css'

type Directory = Awaited<ReturnType<typeof listMetaAccounts>>
export type AdReportSelection = {
  account: Directory['ads']['rows'][number]
  data: Awaited<ReturnType<typeof readMetaAdReport>>
  failure: GraphFailure | null
}

const number = new Intl.NumberFormat('en')

function Count({ value }: { value: number | null | undefined }) {
  return value == null ? <span className={styles.accountMeta}>Unavailable</span> : number.format(value)
}

function listingNote(result: { rows: unknown[]; limited: boolean; failure: GraphFailure | null }, empty: string) {
  if (result.rows.length > 0 && (result.limited || result.failure)) return 'Some accounts could not be loaded.'
  if (result.failure === 'access') return 'Meta denied access. Review the permissions for this connection.'
  if (result.failure === 'expired' || result.failure === 'issuer') return 'Reconnect with Facebook to restore access.'
  if (result.failure === 'rate') return 'Meta is limiting requests. Try again in a minute.'
  if (result.failure || result.limited) return 'Meta could not load these accounts. Try again later.'
  return result.rows.length === 0 ? empty : null
}

function AdsReport({ report }: { report: AdReportSelection }) {
  const { account, data, failure } = report
  const currency = data?.account_currency ?? account.currency
  const spend = currency && data?.spend != null
    ? new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'code' }).format(Number(data.spend))
    : null

  return <div id="meta-ad-report" className={styles.adReport}>
    <h4>{account.name || 'Ad account ' + account.id}</h4>
    <p className={styles.accountMeta}>
      {data?.date_start && data.date_stop && data.date_start <= data.date_stop
        ? `${formatPortalDate(data.date_start)} – ${formatPortalDate(data.date_stop)}`
        : 'Last 30 days'}
    </p>
    {failure ? <p role="status">{listingNote({ rows: [], limited: false, failure }, '')}</p>
      : data ? <dl className={styles.reportMetrics}>
        <div><dt>Spend</dt><dd>{spend ?? 'Unavailable'}</dd></div>
        <div><dt>Impressions</dt><dd><Count value={data.impressions}/></dd></div>
        <div><dt>Clicks</dt><dd><Count value={data.clicks}/></dd></div>
      </dl>
      : <p role="status">Meta returned no report rows for this period.</p>}
  </div>
}

export function MetaAccountDirectory({ wid, directory, selectedPage, report }: {
  wid: string; directory: Directory; selectedPage: string | null; report: AdReportSelection | null
}) {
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
      <p>Accounts available through this workspace’s Facebook connection.</p>
    </header>
    <section className={styles.accountGroup} aria-labelledby="meta-pages-title">
      <div className={styles.accountTitle}>
        <Facebook size={16} aria-hidden="true"/>
        <h3 id="meta-pages-title">Facebook Pages and linked Instagram accounts</h3>
      </div>
      {pages.rows.length > 0 && <p className={styles.accountScrollHint}>Scroll across to see Instagram metrics.</p>}
      {pages.rows.length > 0 && <div className={styles.accountTableRegion} tabIndex={0} role="region" aria-label="Scrollable Facebook and Instagram accounts">
        <table className={styles.accountTable}>
          <thead><tr><th scope="col">Facebook Page</th><th scope="col">Facebook followers</th>
            <th scope="col">Instagram account</th><th scope="col">Instagram followers</th><th scope="col">Instagram posts</th></tr></thead>
          <tbody>{pages.rows.map(page => <tr key={page.id}>
            <th scope="row">
              <bdi>{page.name}</bdi>
              <small className={styles.accountMeta}>ID {page.id}{page.id === selectedPage ? ' · Tracked Page' : ''}</small>
            </th>
            <td><Count value={page.followers}/></td>
            <td>{page.instagram ? <div className={styles.accountLabel}>
              <Instagram size={16} aria-hidden="true"/>
              <div>{page.instagram.username ? <bdi>@{page.instagram.username}</bdi> : 'Instagram professional'}
                <small className={styles.accountMeta}>ID {page.instagram.id}</small></div>
            </div> : <span className={styles.accountMeta}>Link unavailable</span>}</td>
            <td><Count value={page.instagram?.followers_count}/></td>
            <td><Count value={page.instagram?.media_count}/></td>
          </tr>)}</tbody>
        </table>
      </div>}
      {pageNote && <p className={styles.accountMessage} role="status">{pageNote}</p>}
      {grants?.instagram === false && <p className={styles.accountMessage}>Grant Instagram access when reconnecting to view linked profiles and their counts.</p>}
      {canAddBusiness && <div className={styles.accountActions}>
        <p>Business-owned Pages may require additional access. Choose your tracked Page again after authorization.</p>
        <a className={buttonVariants({ variant: 'outline' })}
          href={authorizationPath + '&business=1' + (grants?.ads ? '&ads=1' : '')}>Include business Pages</a>
      </div>}
    </section>
    <section className={styles.accountGroup} aria-labelledby="meta-ads-title">
      <div className={styles.accountTitle}>
        <Megaphone size={16} aria-hidden="true"/>
        <h3 id="meta-ads-title">Ad accounts</h3>
      </div>
      {ads.rows.length > 0 && <div className={styles.accountTableRegion} tabIndex={0} role="region" aria-label="Scrollable Meta ad accounts">
        <table className={`${styles.accountTable} ${styles.adAccountsTable}`}>
          <thead><tr><th scope="col">Account</th><th scope="col">Currency</th><th scope="col">Performance</th></tr></thead>
          <tbody>{ads.rows.map(account => <tr key={account.id}>
            <th scope="row"><bdi>{account.name || 'Ad account ' + account.id}</bdi>
              <small className={styles.accountMeta}>ID {account.id}</small>
            </th>
            <td>{account.currency ?? <span className={styles.accountMeta}>Unavailable</span>}</td>
            <td><Link prefetch={false} className={styles.inlineLink} aria-current={account.id === report?.account.id ? 'true' : undefined}
              aria-label={`View performance for ${account.name || 'ad account ' + account.id}`}
              href={metaPortfolioPath(wid, 'pages') + `&ad=${account.id}#meta-ad-report`}>View performance</Link></td>
          </tr>)}</tbody>
        </table>
      </div>}
      {adsNote && <p className={styles.accountMessage} role="status">{adsNote}</p>}
      {canAddAds && <div className={styles.accountActions}>
        <p>Choose your tracked Page again after authorization.</p>
        <a className={buttonVariants({ variant: 'outline' })}
          href={authorizationPath + '&ads=1' + (grants?.business ? '&business=1' : '')}>Authorize ad accounts</a>
      </div>}
      {report && <AdsReport report={report}/>}
    </section>
  </section>
}
