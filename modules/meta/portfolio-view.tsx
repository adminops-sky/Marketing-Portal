import { formatPortalDate, formatPortalTime } from '@/lib/portal-time'
import { FormSelect } from '@/components/ui/filter-select'
import 'server-only'
import Link from 'next/link'
import { after } from 'next/server'
import { ChevronDown, ExternalLink, Facebook, Instagram, Link2, MessageSquare, RefreshCw } from 'lucide-react'
import { Empty } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { Submit } from '@/components/submit'
import { buttonVariants } from '@/components/ui/button'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import type { requireWorkspace } from '@/modules/workspace/session'
import { MetaAccountDirectory, type AdReportSelection } from './account-directory'
import { disconnectPortfolio, refreshPortfolio, selectPortfolioPage } from './actions'
import { listMetaAccounts, metaAdAccountId, metaPostUrl, MetaGraphError, portfolioComments, readMetaAdReport } from './graph'
import { getMetaConfig, metaPortfolioPath } from './oauth'
import { metaDatabase, refreshMetaPortfolio } from './server'
import styles from './portfolio.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Query = Record<string, string | string[] | undefined>
type Snapshot = {
  day: string; collected_at: string; fb_followers: number | null; ig_followers: number | null;
  ig_media: number | null; instagram_id: string | null
}

const notices: Record<string, string> = {
  cancelled: 'Facebook authorization was cancelled.',
  expired: 'The Facebook authorization has expired. Reconnect to choose a Page.',
  disconnected: 'Facebook was disconnected from this workspace.',
  failed: 'Could not complete the Meta connection. Try again.',
  'page-required': 'Choose a Facebook Page.',
  'page-unavailable': 'That Page is no longer available through this Facebook account.',
  permission: 'A workspace owner or administrator must complete the connection.',
  rate: 'Too many Meta requests. Wait a minute and try again.',
  selected: 'The Facebook Page was connected.',
  connected: 'Meta authorization is ready. Choose the Facebook Page to track.',
  'token-invalid': 'Meta could not verify this User access token. Use a current token for the portal’s Meta app.',
  'token-issuer': 'Use a User access token issued by the Meta app configured for this portal.',
  'token-access': 'Meta denied Page access for this token. Check the permissions and your access to the Page.',
  'token-no-pages': 'This token has no managed Pages. Check the Page permissions and try again.',
  'page-token-format': 'Enter the numeric Facebook Page ID and its complete Page access token in Integrations.',
  'page-token-mismatch': 'The token identifies a different account. Copy the ID and Page access token from the same row in Graph API Explorer’s me/accounts response.',
  'page-token-expired': 'Meta rejected this access token. Generate a current Facebook Page access token and try again.',
  'page-token-access': 'Meta denied access to the Page’s posts. Reissue the Page token with pages_read_engagement and Page access. Include pages_read_user_content to read visitor comments.',
  'page-token-issuer': 'Meta requires valid app credentials for this token. Use a Page token issued by the portal’s configured Meta app or ask your deployment administrator to configure the issuing app’s secret.',
  'page-token-unavailable': 'Meta Page verification is temporarily unavailable. Try again from Integrations.',
  'page-token-setup': 'A deployment administrator must configure the Supabase service role key before connecting a Page token.',
  migration:'Apply the latest database migration before connecting a Page token.',
  refreshed: 'The latest available Meta metrics were saved.',
  'refresh-pending': 'A refresh may already be running or Meta data may be unavailable. The last saved data is shown below.',
  setup: 'A deployment administrator must configure Meta OAuth for this app.',
}

const syncIssues: Record<string, string> = {
  partial: 'Meta returned some data. Reconnect if metrics or comments remain unavailable.',
  access: 'Meta authorization needs attention. A workspace owner or administrator can reconnect.',
  rate: 'Meta is limiting requests. The latest saved data is shown below.',
  unavailable: 'Meta is temporarily unavailable. The latest saved data is shown below.',
  refreshing: 'Refreshing Facebook and Instagram data.',
}

const number = new Intl.NumberFormat('en')
const counter = (count: number | null | undefined) => count == null ? '—' : number.format(count)
const portfolioColumns = 'page_id,page_name,origin,last_attempt,status,instagram_id,instagram_name,facebook_comments,instagram_comments'

function Growth({ snapshots, field }: { snapshots: Snapshot[]; field: 'fb_followers' | 'ig_followers' }) {
  const measured = snapshots.filter(snapshot => snapshot[field] !== null)
  const latest = measured[0]
  const weekAgo = latest && Date.parse(latest.day) - 7 * 86_400_000
  const previous = measured.slice(1).find(snapshot => weekAgo && Date.parse(snapshot.day) <= weekAgo) ?? measured[1]
  const current = latest?.[field]
  const baseline = previous?.[field]
  if (!previous || current == null || baseline == null) return <small>Growth appears after two daily snapshots.</small>
  const difference = current - baseline
  return <small className={styles.growth}>
    {difference > 0 ? '+' : ''}{number.format(difference)} since {formatPortalDate(previous.day)}
  </small>
}

async function loadPortfolio(ctx: Context, query: Query) {
  const wid = ctx.workspace.id
  const isAdmin = ctx.sectionLevels.portfolio==='full' && sourceAdmins.includes(ctx.role)
  const config = getMetaConfig(process.env)
  const admin = metaDatabase()
  const [result, authorization] = await Promise.all([
    ctx.db.from('meta_portfolios').select(portfolioColumns)
      .eq('workspace_id', wid).abortSignal(AbortSignal.timeout(8000)).maybeSingle(),
    admin && config && isAdmin ? admin.rpc('get_meta_graph_token', { wid, actor_id: ctx.user }) : null,
  ])
  if (result.error) throw new Error('Brand Portfolio could not load')
  const portfolio = result.data
  const status = typeof query.meta === 'string' ? query.meta : ''

  if (admin && isAdmin && !['connected','pages','refresh-pending'].includes(status) && portfolio?.origin === 'graph'
    && (portfolio.last_attempt === null || Date.now() - Date.parse(portfolio.last_attempt) >= 300_000)) {
    after(async () => { await refreshMetaPortfolio(admin, wid) })
  }

  const authorizationRow = authorization?.data?.[0]
  const showPages = !!authorizationRow && (portfolio?.origin !== 'graph' || ['connected','pages','page-required','page-unavailable'].includes(status))
  const dailyRequest = portfolio ? Promise.resolve(ctx.db.from('meta_daily_metrics').select('day,collected_at,fb_followers,ig_followers,ig_media,instagram_id')
      .eq('workspace_id', wid).eq('page_id', portfolio.page_id).eq('origin', portfolio.origin)
      .order('day', { ascending: false }).limit(30)) : null
  const expired = Boolean(authorizationRow?.expires_at && Date.parse(authorizationRow.expires_at) <= Date.now())

  let directory: Awaited<ReturnType<typeof listMetaAccounts>> | null = null
  let report: AdReportSelection | null = null
  let pageIssue: string | null = null
  if (admin && config && isAdmin && showPages && authorizationRow && !expired) {
    const budget = await ctx.db.rpc('take_meta_page_budget', { wid })
    if (budget.error) pageIssue = 'Meta accounts could not load. Try reloading.'
    else if (!budget.data) pageIssue = notices.rate
    else {
      const token = authorizationRow.user_token
      directory = await listMetaAccounts(config, token)
      const selectedAd = metaAdAccountId.safeParse(query.ad)
      if (selectedAd.success) {
        const account = directory.ads.rows.find(account => account.id === selectedAd.data)
        if (account) {
          try {
            report = { account, data: await readMetaAdReport(config, account.id, token), failure: null }
          } catch (error) {
            report = { account, data: null, failure: error instanceof MetaGraphError ? error.reason : 'unavailable' }
          }
        } else {
          pageIssue = 'The selected ad account is unavailable through this Meta connection.'
        }
      }
    }
  }
  const daily = await dailyRequest
  return {
    wid, isAdmin, configured: !!admin, oauthConfigured: !!admin && !!config, hasUserToken:!!authorizationRow,
    portfolio, status, showPages, connected: !!authorizationRow || portfolio?.origin==='graph', expired,
    authorizationFailed: !!authorization?.error, snapshots: daily?.data ?? [], dailyFailed: !!daily?.error,
    directory, report, pageIssue,
  }
}

export async function Portfolio({ ctx, query }: { ctx: Context; query: Query }) {
  const {
    wid, isAdmin, configured, oauthConfigured, hasUserToken, portfolio, status, showPages, connected, expired, authorizationFailed,
    snapshots: storedSnapshots, dailyFailed, directory, report, pageIssue,
  } = await loadPortfolio(ctx, query)
  const pages = directory?.pages.rows.filter(page => page.selectable) ?? []
  const snapshots = storedSnapshots.map(snapshot => portfolio?.origin === 'graph' && snapshot.instagram_id !== portfolio.instagram_id
    ? { ...snapshot, ig_followers: null, ig_media: null } : snapshot)
  const latest = snapshots[0]
  const igLinked = !!portfolio?.instagram_id || (portfolio?.origin === 'demo' && latest?.ig_followers != null)
  const facebook = portfolioComments.safeParse(portfolio?.facebook_comments).data ?? []
  const instagram = portfolioComments.safeParse(portfolio?.instagram_comments).data ?? []
  const comments = [...facebook, ...instagram].sort((a,b) => b.at.localeCompare(a.at)).slice(0, 24)
  const connect = isAdmin && oauthConfigured ? <a href={`/api/auth/meta/login?workspace=${wid}${connected ? '&retry=1' : ''}`}
    className={connected ? styles.inlineLink : buttonVariants({ size:'lg', className:styles.action })}>
    {!connected && <Facebook aria-hidden="true"/>}{connected ? 'Reconnect with Facebook' : 'Connect with Facebook'}
  </a> : null

  return <>
    <PageHeading title="Brand Portfolio"
      description="Track Facebook and Instagram growth and review the accounts authorized in Meta."/>
    <div className={styles.stack}>
    {Object.hasOwn(notices,status) && <p className={`notice ${['disconnected','selected','connected','refreshed'].includes(status) ? 'success' : 'warning'}`} role="status">
      {notices[status]}</p>}
    {authorizationFailed && <p className="notice warning" role="status">Facebook authorization could not be checked. Try reloading.</p>}
    {(!portfolio || isAdmin) && <section className="panel" aria-labelledby="portfolio-connection">
      <header className={styles.connection}>
        <span className={styles.connectionIcon}><Link2 size={20} aria-hidden="true"/></span>
        <div className={styles.connectionBody}>
          <h2 id="portfolio-connection">{connected ? 'Facebook connection' : 'Connect a company Page'}</h2>
          <p>{expired ? 'Your Facebook authorization has expired.'
            : portfolio?.origin === 'graph' && connected ? 'Manage which Facebook Page is connected to this workspace.'
            : connected ? 'Choose the Page you want to track in this workspace.'
            : !isAdmin ? 'Ask a workspace owner or administrator to connect a Facebook Page.'
            : 'Connect a Facebook Page you manage from Integrations.'}</p>
        </div>
        <div className={styles.connectionActions}>
          {isAdmin && configured && connected && !expired && portfolio?.origin === 'graph' && !showPages &&
            <form action={refreshPortfolio.bind(null, wid)}><Submit secondary><RefreshCw aria-hidden="true"/>Refresh data</Submit></form>}
          {hasUserToken && !showPages && !expired &&
            <Link prefetch={false} href={metaPortfolioPath(wid, 'pages') + '#meta-accounts'} className={buttonVariants({ variant:'outline', size:'lg', className:styles.action })}>View Meta accounts</Link>}
          {isAdmin && ctx.features.includes('integrations') && <Link className={connected ? styles.inlineLink : buttonVariants({variant:'outline',size:'lg'})}
            href={workspaceViewPath(wid,'integrations')+'#meta'}>{connected?'Manage Meta connection':'Connect with Page token'}</Link>}
          {isAdmin && portfolio?.origin==='graph' && ctx.features.includes('campaigns') && <Link className={styles.inlineLink}
            href={workspaceViewPath(wid,'campaigns')}>Import ad campaigns</Link>}
          {connect}
        </div>
      </header>
      {isAdmin && connected && <div className={styles.connectionOptions}>
        {pageIssue && <p role="status">{pageIssue} <Link prefetch={false} className={styles.inlineLink} href={metaPortfolioPath(wid, 'pages')}>Reload accounts</Link></p>}
        {pages.length > 0 && <form action={selectPortfolioPage.bind(null, wid)} className={styles.pagePicker}>
            <FormSelect label="Managed Facebook Page" name="page_id" required placeholder="Select a Page"
              defaultValue={pages.some(page=>page.id===portfolio?.page_id) ? portfolio?.page_id : ''}
              options={pages.map(page=>({value:page.id,label:page.name}))}/>
            <Submit>Connect selected Page</Submit>
          </form>}
        <details className={styles.disconnect}>
          <summary>Disconnect Facebook <ChevronDown size={14} aria-hidden="true"/></summary>
          <form action={disconnectPortfolio.bind(null, wid)}>
            <p>Stop future Facebook and Instagram refreshes for this workspace.</p>
            <Submit secondary>Disconnect this workspace</Submit>
          </form>
        </details>
      </div>}
    </section>}
    {directory && <MetaAccountDirectory wid={wid} directory={directory} report={report}
      selectedPage={portfolio?.origin === 'graph' ? portfolio.page_id : null}/>}
    {portfolio && <>
      <section className="panel" aria-labelledby="portfolio-page">
        <header className={styles.portfolioHeader}>
          <div>
            <h2 id="portfolio-page"><bdi>{portfolio.page_name}</bdi></h2>
            <p>{portfolio.instagram_name ? <bdi>@{portfolio.instagram_name}</bdi> : igLinked ? 'Instagram connected' : 'No Instagram account connected to this portfolio'}</p>
          </div>
          <div className={styles.capture}>
            <span className="badge">{portfolio.origin === 'demo' ? 'Demo data' : portfolio.status === 'current' ? 'Up to date' : 'Saved data'}</span>
            {latest && <small>Captured <time dateTime={latest.collected_at}>{formatPortalTime(latest.collected_at)}</time></small>}
          </div>
        </header>
        <dl className={styles.metrics}>
          <div>
            <dt><Facebook size={15} aria-hidden="true"/> Facebook followers</dt>
            <dd><strong>{counter(snapshots.find(snapshot => snapshot.fb_followers !== null)?.fb_followers)}</strong>
              <Growth snapshots={snapshots} field="fb_followers"/></dd>
          </div>
          {igLinked && <>
            <div>
              <dt><Instagram size={15} aria-hidden="true"/> Instagram followers</dt>
              <dd><strong>{counter(snapshots.find(snapshot => snapshot.ig_followers !== null)?.ig_followers)}</strong>
                <Growth snapshots={snapshots} field="ig_followers"/></dd>
            </div>
            <div>
              <dt><Instagram size={15} aria-hidden="true"/> Instagram posts</dt>
              <dd><strong>{counter(snapshots.find(snapshot => snapshot.ig_media !== null)?.ig_media)}</strong></dd>
            </div>
          </>}
        </dl>
        {portfolio.origin === 'graph' && Object.hasOwn(syncIssues,portfolio.status) &&
          <p className={styles.syncIssue} role="status">{syncIssues[portfolio.status]}</p>}
      </section>
      <div className={styles.detailGrid}>
        <section className="panel" aria-labelledby="portfolio-snapshots">
          <header className="panel-header"><div><h2 id="portfolio-snapshots">Daily snapshots</h2><p>Follower and post totals by date.</p></div></header>
          {dailyFailed ? <Empty title="Snapshots could not load">Try reloading the portfolio.</Empty>
            : snapshots.length ? <div className={styles.snapshotRegion} tabIndex={0} role="region" aria-label="Scrollable daily snapshots">
              <table className={styles.snapshots}><thead><tr><th scope="col">Day</th><th scope="col">Facebook followers</th>
                {igLinked && <><th scope="col">Instagram followers</th><th scope="col">Instagram posts</th></>}</tr></thead>
                <tbody>{snapshots.map(snapshot => <tr key={snapshot.day}><th scope="row"><time dateTime={snapshot.day}>{formatPortalDate(snapshot.day)}</time></th>
                  <td>{counter(snapshot.fb_followers)}</td>{igLinked && <><td>{counter(snapshot.ig_followers)}</td><td>{counter(snapshot.ig_media)}</td></>}</tr>)}</tbody>
              </table></div>
              : <Empty title="No snapshots yet">The first successful refresh starts your follower history.</Empty>}
        </section>
        <section className="panel" aria-labelledby="portfolio-comments">
          <header className="panel-header"><div><h2 id="portfolio-comments">Recent comments</h2><p>Direct comments on your latest Facebook and Instagram posts.</p></div>
            <MessageSquare size={18} aria-hidden="true"/></header>
          {comments.length ? <ul className="divide-y divide-border">
            {comments.map(comment => {
              const url = metaPostUrl(comment.url)
              return <li key={comment.platform + comment.id} className="px-4 py-3 wrap-anywhere">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <span className="badge">{comment.platform}</span>
                  {comment.author && <bdi>{comment.author}</bdi>}
                  <time className="text-muted-foreground" dateTime={comment.at}>{formatPortalTime(comment.at)}</time>
                </div>
                <p dir="auto" className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{comment.text}</p>
                {url && <a href={url} target="_blank" rel="noopener noreferrer" className={`${styles.inlineLink} mt-2 text-xs`}>
                  View post on {comment.platform} <ExternalLink size={12} aria-hidden="true"/>
                </a>}
              </li>
            })}
          </ul> : <Empty title="No direct comments to show">Comments will appear here as Meta returns them for your published posts.</Empty>}
        </section>
      </div>
    </>}
    </div>
  </>
}
