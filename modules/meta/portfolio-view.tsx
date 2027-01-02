import { FixedTable } from '@/components/data-table'
import { ConfirmAction } from '@/modules/workspace/record-controls'
import { formatPortalDate, formatPortalTime } from '@/lib/portal-time'
import { CompanyInsights } from './social-view'
import { socialApps } from './app-config'
import 'server-only'
import Link from 'next/link'
import { Facebook01Icon, InstagramIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { ChevronDown, ExternalLink, Link2, MessageSquare, RefreshCw } from 'lucide-react'
import { Empty } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { Submit } from '@/components/submit'
import { FormSelect } from '@/components/ui/filter-select'
import { buttonVariants } from '@/components/ui/button'
import { clientChoices, type ClientChoice } from '@/modules/workspace/client-data'
import { sourceAdmins } from '@/modules/workspace/contracts'
import { workspaceViewName, workspaceViewPath } from '@/modules/workspace/navigation'
import type { requireWorkspace } from '@/modules/workspace/session'
import { MetaAccountDirectory } from './account-directory'
import { disconnectPortfolio, linkAccountClient, refreshPortfolio } from './actions'
import { listMetaAccounts, metaPostUrl, portfolioComments } from './graph'
import { metaPortfolioPath } from './oauth'
import { metaDatabase } from './server'
import { networks, type SocialAccount } from './social-contracts'
import styles from './portfolio.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
type Query = Record<string, string | string[] | undefined>
type Snapshot = {
  day: string; collected_at: string; fb_followers: number | null; ig_followers: number | null;
  ig_media: number | null; instagram_id: string | null
}

const notices: Record<string, string> = {
  mapped: 'Account connected. The first snapshot is queued.',
  queued: 'Refresh queued for the next scheduled run.',
  paused: 'Refreshes paused. Choose Refresh to resume.',
  removed: 'Account disconnected and saved analytics removed.',
  'client-gone': 'That client or account is no longer available. Choose again.',
  'client-denied': 'You can no longer change these accounts. Ask a workspace administrator to check your access.',
  'client-failed': 'Could not save the client. Reload the page and try again.',
  'app-secret': 'The app ID or secret is not accepted. A Super Admin must correct it in Integrations.',
  'provider-rate': 'Meta is limiting requests. Try again in a few minutes.',
  'mapping-taken': 'This account may already be connected in another workspace. Disconnect it there first.',
  'page-token-signed-in': 'This workspace is signed in with Facebook. Choose the Page under View Meta accounts instead of entering a token.',
  'mapping-failed': 'Could not connect that account. Verify ownership and authorize again.',
  'change-failed': 'Could not change this account. Check permissions and retry after the current refresh or cooldown.',
  'tiktok-setup': 'TikTok Login Kit requires server configuration and an approved HTTPS callback.',
  'tiktok-confirm': 'Confirm your TikTok profile below within ten minutes.',
  'tiktok-cancelled': 'TikTok authorization cancelled.',
  'tiktok-access': 'Reconnect and grant access to your TikTok profile and public videos.',
  'tiktok-failed': 'Could not verify this TikTok account. Try connecting again.',
  'tiktok-unavailable': 'TikTok is unavailable. Try connecting later.',
  'tiktok-rate': 'TikTok is limiting requests. Try again later.',
  'tiktok-revoke': 'Account removed locally. Revoke app access in TikTok settings.',
  cancelled: 'Facebook authorization was cancelled.',
  expired: 'The Facebook authorization has expired. Reconnect to choose a Page.',
  disconnected: 'Meta accounts were disconnected from this workspace.',
  failed: 'Could not complete the Meta connection. Try again.',
  'page-required': 'Choose a Facebook Page.',
  'page-unavailable': 'That Page is no longer available through this Facebook account.',
  permission: 'A workspace owner or administrator must complete the connection.',
  rate: 'Too many connection requests. Wait a minute and try again.',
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
  const admin = metaDatabase()
  const [result, authorization, social, apps, clients] = await Promise.all([
    ctx.db.from('meta_portfolios').select(portfolioColumns)
      .eq('workspace_id', wid).abortSignal(AbortSignal.timeout(8000)).maybeSingle(),
    admin && isAdmin ? ctx.db.rpc('social_meta_status',{wid}) : null,
    ctx.db.rpc('social_accounts',{wid}),
    isAdmin ? socialApps() : null,
    clientChoices(ctx),
  ])
  const config=apps?.meta
  if (result.error) throw new Error('Company Portfolio could not load')
  const portfolio = result.data
  const status = typeof query.meta === 'string' ? query.meta : ''

  const authorizationRow = authorization?.data?.[0]
  const showPages = !!authorizationRow && ['connected','pages','page-required','page-unavailable'].includes(status)
  const dailyRequest = portfolio ? Promise.resolve(ctx.db.from('meta_daily_metrics').select('day,collected_at,fb_followers,ig_followers,ig_media,instagram_id')
      .eq('workspace_id', wid).eq('page_id', portfolio.page_id).eq('origin', portfolio.origin)
      .order('day', { ascending: false }).limit(30)) : null
  const expired = Boolean(authorizationRow?.expires_at && Date.parse(authorizationRow.expires_at) <= Date.now())

  let directory: Awaited<ReturnType<typeof listMetaAccounts>> | null = null
  let pageIssue: string | null = null
  if (admin && config && isAdmin && showPages && authorizationRow && !expired) {
    const budget = await ctx.db.rpc('take_meta_page_budget', { wid })
    if (budget.error) pageIssue = 'Meta accounts could not load. Try reloading.'
    else if (!budget.data) pageIssue = notices.rate
    else {
      const grant = await admin.rpc('get_meta_graph_token',{wid,actor_id:ctx.user})
      const token = grant.data?.[0]?.user_token
      if (token) directory = await listMetaAccounts(config,token)
      else pageIssue = notices.expired
    }
  }
  const daily = await dailyRequest
  return {
    wid, isAdmin, tikTokReady:!!apps?.tiktok, configured: !!admin, oauthConfigured: !!admin && !!config, hasUserToken:!!authorizationRow && !!config,
    portfolio, status, showPages, connected: !!authorizationRow || portfolio?.origin==='graph', expired,
    authorizationFailed: !!authorization?.error, snapshots: daily?.data ?? [], dailyFailed: !!daily?.error,
    directory, social, pageIssue, clients,
  }
}

/** Whose page or ad account each one is. Who manages the accounts chooses it, everybody else reads the clients they can open. */
function AccountClients({wid,accounts,clients,edit,saved}:{wid:string;accounts:SocialAccount[];clients:ClientChoice[];edit:boolean;saved:boolean}) {
  const rows=accounts.filter(({status,client_id})=>status!=='confirm' && clients.some(({id})=>edit || id===client_id))
  if (!rows.length) return null
  return <section className="panel" aria-labelledby="account-clients">
    <header className="panel-header"><div><h2 id="account-clients" className="scroll-mt-28">Clients of these accounts</h2>
      <p>New leads from a page belong to its client.{edit && ' An account without a client is shown only to the Owner, Admins and the Managing director.'}</p></div></header>
    {saved && <p className="px-4 pb-3 text-sm" role="status">Client saved.</p>}
    <ul>{rows.map(({id,provider,display_name,client_id})=>{
      const client=clients.find(item=>item.id===client_id)
      return <li key={id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t px-4 py-2.5 text-sm wrap-anywhere">
        <p>{networks[provider]}: <bdi>{display_name}</bdi></p>
        {edit && (client || !client_id) ? <form action={linkAccountClient.bind(null,wid,id)} aria-label={'Client of '+networks[provider]+' '+display_name} className="flex items-center gap-2 max-sm:w-full">
          <FormSelect hideLabel className="w-60 max-sm:flex-1" label={'Client of '+networks[provider]+' '+display_name} name="client" defaultValue={client_id ?? ''}
            options={[{value:'',label:'No client'},...clients.filter(item=>!item.ended || item===client).map(item=>({value:item.id,label:item.name}))]}/>
          <Submit secondary>Save</Submit>
        </form> : client && <Link className="quiet-link" href={workspaceViewPath(wid,'accounts')+'?account='+client.id}><bdi>{client.name}</bdi></Link>}
      </li>
    })}</ul>
  </section>
}

export async function Portfolio({ ctx, query }: { ctx: Context; query: Query }) {
  const {
    wid, isAdmin, tikTokReady, configured, oauthConfigured, hasUserToken, portfolio, status, showPages, connected, expired, authorizationFailed,
    snapshots: storedSnapshots, dailyFailed, directory, social, pageIssue, clients,
  } = await loadPortfolio(ctx, query)
  const snapshots = storedSnapshots.map(snapshot => portfolio?.origin === 'graph' && snapshot.instagram_id !== portfolio.instagram_id
    ? { ...snapshot, ig_followers: null, ig_media: null } : snapshot)
  const latest = snapshots[0]
  const igLinked = !!portfolio?.instagram_id || (portfolio?.origin === 'demo' && latest?.ig_followers != null)
  const facebook = portfolioComments.safeParse(portfolio?.facebook_comments).data ?? []
  const instagram = portfolioComments.safeParse(portfolio?.instagram_comments).data ?? []
  const comments = [...facebook, ...instagram].sort((a,b) => b.at.localeCompare(a.at)).slice(0, 24)
  const connect = isAdmin && oauthConfigured ? <a href={`/api/auth/meta/login?workspace=${wid}${connected ? '&retry=1' : ''}`}
    className={connected ? styles.inlineLink : buttonVariants({ size:'lg', className:styles.action })}>
    {!connected && <HugeiconsIcon icon={Facebook01Icon} strokeWidth={2} aria-hidden="true"/>}{connected ? 'Reconnect with Facebook' : 'Connect with Facebook'}
  </a> : null

  return <>
    <PageHeading title={workspaceViewName('portfolio')}
      description="Compare account activity and top content across reporting periods."
      action={isAdmin && !!social.data?.length && <a href="#portfolio-connection" className={buttonVariants({variant:'outline',size:'lg'})}>
        <Link2 aria-hidden="true"/>Connections
      </a>}/>
    <div className={styles.stack}>
    {Object.hasOwn(notices,status) && <p className={`notice ${['disconnected','selected','connected','refreshed','mapped','removed','queued','paused','tiktok-confirm'].includes(status) ? 'success' : 'warning'}`} role="status">
      {notices[status]}</p>}
    {authorizationFailed && <p className="notice warning" role="status">Facebook authorization could not be checked. Try reloading.</p>}
    {social.error ? <p role="alert" className="notice warning">Could not load your company accounts. Try reloading.</p> :
      <CompanyInsights ctx={ctx} query={query} accounts={social.data} canManage={isAdmin}/>}
    <AccountClients wid={wid} accounts={social.data ?? []} clients={clients} edit={isAdmin} saved={status==='client-saved'}/>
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
            <dt><HugeiconsIcon icon={Facebook01Icon} strokeWidth={2} size={15} aria-hidden="true"/> Facebook followers</dt>
            <dd><strong>{counter(snapshots.find(snapshot => snapshot.fb_followers !== null)?.fb_followers)}</strong>
              <Growth snapshots={snapshots} field="fb_followers"/></dd>
          </div>
          {igLinked && <>
            <div>
              <dt><HugeiconsIcon icon={InstagramIcon} strokeWidth={2} size={15} aria-hidden="true"/> Instagram followers</dt>
              <dd><strong>{counter(snapshots.find(snapshot => snapshot.ig_followers !== null)?.ig_followers)}</strong>
                <Growth snapshots={snapshots} field="ig_followers"/></dd>
            </div>
            <div>
              <dt><HugeiconsIcon icon={InstagramIcon} strokeWidth={2} size={15} aria-hidden="true"/> Instagram posts</dt>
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
              : snapshots.length ? <FixedTable label="Daily snapshots"><thead><tr><th scope="col">Day</th><th scope="col">Facebook followers</th>
                  {igLinked && <><th scope="col">Instagram followers</th><th scope="col">Instagram posts</th></>}</tr></thead>
                  <tbody>{snapshots.map(snapshot => <tr key={snapshot.day}><th scope="row"><time dateTime={snapshot.day}>{formatPortalDate(snapshot.day)}</time></th>
                    <td>{counter(snapshot.fb_followers)}</td>{igLinked && <><td>{counter(snapshot.ig_followers)}</td><td>{counter(snapshot.ig_media)}</td></>}</tr>)}</tbody>
                </FixedTable>
                : <Empty title="No snapshots yet">The first successful refresh starts your follower history.</Empty>}
          </section>
          <section className="panel" aria-labelledby="portfolio-comments">
            <header className="panel-header"><div><h2 id="portfolio-comments">Recent comments</h2><p>Direct comments on your latest Facebook posts.</p></div>
              <MessageSquare size={18} aria-hidden="true"/></header>
            {comments.length ? <ul className="divide-y divide-border">
              {comments.map(comment => {
                const url = metaPostUrl(comment.url)
                return <li key={comment.platform + comment.id} className="px-4 py-3 wrap-anywhere">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    <span className="badge">{comment.platform}</span>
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
    {!isAdmin && !portfolio && social.data?.length===0 && <section className="panel">
      <Empty title="No accounts to show">No page or ad account of your clients is connected yet.</Empty></section>}
    {isAdmin && <details className="panel workflow-fold"
      open={Boolean((!social.data?.length && !portfolio) || expired || authorizationFailed || pageIssue || showPages || status || portfolio?.status==='access')}>
      <summary>Account connections <ChevronDown size={16} aria-hidden="true"/></summary>
      <section aria-labelledby="portfolio-connection">
        <header className={styles.connection}>
          <span className={styles.connectionIcon}><Link2 size={20} aria-hidden="true"/></span>
          <div className={styles.connectionBody}>
            <h2 id="portfolio-connection" className="scroll-mt-28" tabIndex={-1}>{connected ? 'Meta connection' : 'Facebook and Instagram'}</h2>
            <p>{expired ? 'Your Facebook authorization has expired.'
              : portfolio?.origin === 'graph' && connected ? 'Manage your company accounts and legacy Page connection.'
              : connected ? 'Choose which company accounts to track in this workspace.'
              : 'Connect with Facebook to choose accounts or add a Page token in Integrations.'}</p>
          </div>
          <div className={styles.connectionActions}>
            {isAdmin && configured && connected && !expired && portfolio?.origin === 'graph' && !showPages &&
              <form action={refreshPortfolio.bind(null, wid)}><Submit secondary><RefreshCw aria-hidden="true"/>Refresh data</Submit></form>}
            {hasUserToken && !showPages && !expired &&
              <Link prefetch={false} href={metaPortfolioPath(wid, 'pages') + '#meta-accounts'} className={buttonVariants({ variant:'outline', size:'lg', className:styles.action })}>View Meta accounts</Link>}
            {isAdmin && ctx.features.includes('integrations') && <Link className={connected ? styles.inlineLink : buttonVariants({variant:'outline',size:'lg'})}
              href={workspaceViewPath(wid,'integrations')+'?setup=meta#meta'}>{connected?'Manage Meta connection':'Connect with Page token'}</Link>}
            {isAdmin && portfolio?.origin==='graph' && ctx.features.includes('campaigns') && <Link className={styles.inlineLink}
              href={workspaceViewPath(wid,'campaigns')}>Import ad campaigns</Link>}
            {connect}
          </div>
        </header>
        {isAdmin && connected && <div className={styles.connectionOptions}>
          {pageIssue && <p role="status">{pageIssue} <Link prefetch={false} className={styles.inlineLink} href={metaPortfolioPath(wid, 'pages')}>Reload accounts</Link></p>}
          <details className={styles.disconnect}>
            <summary>Disconnect all Meta accounts <ChevronDown size={14} aria-hidden="true"/></summary>
            <form action={disconnectPortfolio.bind(null, wid)}>
              <p>Remove all Meta connections and their company snapshots from this workspace.</p>
              <ConfirmAction label="Disconnect all Meta accounts"
                description="Remove every Meta connection and its saved company snapshots from this workspace? New leads from these Pages will no longer belong to a client."/>
            </form>
          </details>
        </div>}
      </section>
      {directory && <MetaAccountDirectory wid={wid} directory={directory}/>}
      {isAdmin && <section className="border-t" aria-labelledby="tiktok-connection">
        <header className={styles.connection}>
          <span className={styles.connectionIcon}><Link2 size={20} aria-hidden="true"/></span>
          <div className={styles.connectionBody}>
            <h2 id="tiktok-connection">TikTok</h2>
            <p>{configured && tikTokReady
              ? 'Sign in to the company profile and confirm it here to track public videos and follower totals.'
              : 'A deployment administrator must configure TikTok Login Kit and Display API access.'}</p>
          </div>
          {configured && tikTokReady && <a className={buttonVariants({variant:'outline',size:'lg'})}
            href={'/api/auth/tiktok/login?workspace='+wid}>Connect TikTok</a>}
        </header>
      </section>}
    </details>}
    </div>
  </>
}
