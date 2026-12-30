import { DatePickerField } from '@/components/ui/date-picker'
import { ConfirmAction } from '@/modules/workspace/record-controls'
import 'server-only'
import Link from 'next/link'
import { Empty } from '@/components/fields'
import { FilterForm } from '@/components/filter-form'
import { Submit } from '@/components/submit'
import { FormSelect } from '@/components/ui/filter-select'
import { formatPortalDate, formatPortalTime } from '@/lib/portal-time'
import type { requireWorkspace } from '@/modules/workspace/session'
import { networks, socialStatus, type Provider, type SocialAccount } from './social-contracts'
import { field, numberAt, observationWindow, reportRows } from './social-math'
import { chooseCompanyAccount, manageCompanyAccount } from './actions'
import { PlatformTrend, SocialTrend } from './charts'
import { ChevronDown, TrendingDown, TrendingUp } from 'lucide-react'
import { FixedTable } from '@/components/data-table'
import styles from './portfolio.module.css'

const labels:Record<string,string>={
  videoViews:'3-second video views',
  posts:'Posts',followers:'Followers',likes:'Likes',comments:'Comments',shares:'Shares',saves:'Saves',
  views:'Views',reach:'Reach',uniqueViewers:'Unique viewers',profileViews:'Profile views',interactions:'Interactions',
  spend:'Spend',clicks:'Clicks',impressions:'Impressions',ctr:'CTR (%)',cpc:'CPC',cpm:'CPM',
}
const metricKeys:Record<Provider,string[]>={
  facebook:['followers','views','uniqueViewers','videoViews'],
  instagram:['followers','posts','profileViews','views','reach','interactions','saves','shares'],
  tiktok:['followers','posts','likes'],
  meta_ads:['spend','impressions','clicks','ctr','cpc','cpm'],
}
const number=new Intl.NumberFormat('en',{maximumFractionDigits:2})
const change=new Intl.NumberFormat('en',{maximumFractionDigits:2,signDisplay:'exceptZero'})
const display=(n:number|null)=>n===null?'Unavailable':number.format(n)

function compared({delta}:ReturnType<typeof reportRows>,key:string) {
  const difference=delta(key)
  return difference===null ? undefined : change.format(difference)+(key==='ctr'?' pp':'')+' vs previous'
}

function preferredAccount(accounts:SocialAccount[]) {
  return accounts.find(row=>row.last_success_at && !row.demo) ?? accounts.find(row=>row.last_success_at) ?? accounts[0]
}

export async function CompanyInsights({ctx,accounts,query,canManage}:{
  ctx:Awaited<ReturnType<typeof requireWorkspace>>;accounts:SocialAccount[];query:Record<string,string|string[]|undefined>;canManage:boolean
}) {
  const wid=ctx.workspace.id
  const mapped=accounts.filter(row=>row.status!=='confirm')
  const candidate=accounts.find(row=>row.status==='confirm')
  const selected=query.account===undefined
    ? preferredAccount(mapped)
    : mapped.find(row=>row.id===query.account)
  const range=observationWindow(query.days,query.asOf)
  const href='/w/'+wid+'/portfolio'
  if (query.account!==undefined && !selected) return <section className="panel">
    <Empty title="Company account unavailable">
      This account is no longer available in this workspace.{' '}
      <Link className="quiet-link" href={href+'?days='+range.size+'&asOf='+range.end}>View available accounts</Link>
    </Empty>
  </section>
  const platforms=selected ? await Promise.all([...new Set(mapped.map(row=>row.provider))].map(async network=>{
    const account=selected.provider===network ? selected : preferredAccount(mapped.filter(row=>row.provider===network))
    const saved=await ctx.db.rpc('social_history',{wid,account:account.id,first_day:range.previous,last_day:range.end})
    return {account,saved,report:reportRows(saved.data??[],range,network)}
  })) : []
  const open=platforms.find(row=>row.account===selected)
  const confirm=canManage && candidate && <form action={chooseCompanyAccount.bind(null,wid)} className={'panel '+styles.socialBar}>
    <input type="hidden" name="network" value="tiktok"/>
    <input type="hidden" name="account" value={candidate.id}/>
    <p>Add TikTok profile <bdi>{candidate.display_name}</bdi> to <bdi>{ctx.workspace.name}</bdi>?</p>
    <Submit>Confirm TikTok account</Submit>
  </form>
  if (!selected || !open) return confirm||null
  const provider=selected.provider
  const paid=provider==='meta_ads'
  const data=open.saved
  const {trendFor,previousFor,history,current,previous,top,rank,observed,previousObserved}=open.report
  const measured=metricKeys[provider].filter(key=>trendFor(key).some(point=>point.value!==null))
  const missing=metricKeys[provider].filter(key=>!measured.includes(key))
  const series=measured.map(key=>({
    // Meta reports these for one day. Without the word they look like the total of the chosen period.
    label:paid ? 'Rolling 30-day '+labels[key] : provider!=='tiktok' && !['followers','posts'].includes(key) ? 'One-day '+labels[key] : labels[key],
    value:display(numberAt(current?.metrics,key)),
    note:compared(open.report,key),
    points:trendFor(key).map((point,i)=>({...point,before:previousFor(key)[i].value})),
  }))

  const columns=paid?['clicks','impressions','spend','ctr','cpc','cpm']:provider==='facebook'?
    ['likes','comments','shares']:['views','likes','comments','shares',...(provider==='instagram'?['saves']:[])]
  const metrics=current?.metrics
  const highest=Math.max(...top.map(post=>numberAt(post,rank) ?? 0))
  const imported=field(metrics,'source')==='meta_daily_metrics'
  const countries=field(metrics,'countries')
  const conversions=field(metrics,'conversions')
  const periodEnd=field(metrics,'periodEnd')
  const stale=selected.last_success_at && range.now-Date.parse(selected.last_success_at)>36*3600000
  return <>{confirm}
    <section className={'panel '+styles.insights} aria-labelledby="social-account">
      <nav className={styles.platforms} aria-label="Company platforms">
        {platforms.map(({account,saved,report})=>{
          const key=account.provider==='meta_ads' ? 'spend' : 'followers'
          const value=numberAt(report.current?.metrics,key)
          const difference=report.delta(key)
          const Direction=difference && difference>0 ? TrendingUp : TrendingDown
          return <Link key={account.provider} prefetch={false} aria-current={account===selected?'page':undefined}
            href={href+'?account='+account.id+'&days='+range.size+'&asOf='+range.end}>
            <span>{networks[account.provider]}</span>
            {value===null ? <small>{saved.error ? 'Could not load' : 'No data in this window'}</small> : <>
              <strong>{number.format(value)} <span>{labels[key].toLowerCase()}</span></strong>
              <small>{!!difference && <Direction size={14} aria-hidden="true"/>}{compared(report,key) ?? 'No earlier period to compare'}</small>
              <PlatformTrend points={report.points}/>
            </>}
          </Link>
        })}
      </nav>
      <FilterForm action={href} className={styles.filters} aria-label="Account and dates">
        {mapped.length===platforms.length ? <input type="hidden" name="account" value={selected.id}/>
          : <FormSelect name="account" label="Company account" defaultValue={selected.id} options={mapped.map(row=>({
          value:row.id,label:networks[row.provider]+': '+row.display_name+(row.demo?' (demo)':''),
        }))}/>}
        <FormSelect name="days" label="Observation window" defaultValue={String(range.size)}
          options={['7','30','90'].map(value=>({value,label:value+' days'}))}/>
        <DatePickerField key={range.end} label="Through" name="asOf" defaultValue={range.end} max={range.today} min="2010-01-01"/>
        <Submit>Apply</Submit>
      </FilterForm>
      <header className={styles.portfolioHeader}>
        <div>
          <div className={styles.accountIdentity}>
            <h2 id="social-account"><bdi>{selected.display_name}</bdi></h2>
            <span className="badge">{selected.demo?'Demo data':socialStatus[selected.status]??'Status unavailable'}</span>
            {stale && <span className={styles.stale}>Stale data</span>}
          </div>
          <p className={styles.sync}>
            {selected.last_success_at && <span>Last sync <time dateTime={selected.last_success_at}>{formatPortalTime(selected.last_success_at)}</time> Cairo</span>}
            {current && !data.error && <span>{observed} of {range.size} days observed</span>}
            {paid && current && <span>Rolling 30 days, {String(field(metrics,'currency')??'currency unavailable')}</span>}
            {canManage && selected.status==='sponsor' && <span>Choose Refresh to continue in your name. No new sign-in is needed while the saved one is valid.</span>}
          </p>
        </div>
        {canManage && !selected.demo && <form action={manageCompanyAccount.bind(null,wid,selected.id)} className={styles.connectionActions}>
          {selected.status!=='access' && <>
            {selected.status!=='refreshing' && <Submit secondary name="command" value="refresh">Refresh</Submit>}
            {!['paused','sponsor'].includes(selected.status) && <Submit secondary name="command" value="cancel">Pause</Submit>}
          </>}
          <details className={styles.disconnect}><summary>Disconnect</summary>
            <p>Remove this account and its snapshots?</p>
            <ConfirmAction name="command" value="disconnect" label="Confirm disconnect"
              description={<>Disconnect <bdi>{selected.display_name}</bdi> and remove its saved analytics from this workspace?{['facebook','instagram'].includes(provider) && ' New leads from it will no longer belong to its client.'}</>}/>
          </details>
        </form>}
      </header>
      {data.error ? <Empty title="Snapshots could not load">Try again later.</Empty> :
        !current ? <Empty title="No observations for this period">Choose another date or wait for a successful refresh.</Empty> : <>
        <div className={styles.board}>
        <div>
        <SocialTrend series={series} key={selected.id}/>
        {series.length>0 && missing.length>0 && <p className={styles.socialNote}>
          {networks[provider]} did not report {new Intl.ListFormat('en').format(missing.map(key=>labels[key]))} in this window.</p>}
        </div>
        <section aria-labelledby="top-content" className={styles.content}>
        <header className="panel-header"><div>
          <h3 id="top-content">{paid?'Campaigns and ads':'Top content'} by {provider==='facebook'?'reactions':labels[rank].toLowerCase()}</h3>
          <p>{paid?'Rolling 30-day ad performance.':'Lifetime counts for sampled posts published during this window.'}</p>
        </div></header>
        {top.length ? <FixedTable label={paid?'Campaigns and ads':'Top content'} className={styles.contentTable}>
          <thead><tr><th scope="col">{paid?'Campaign / ad':'Post'}</th>
            {columns.map(key=><th key={key} scope="col">{key==='likes'&&provider==='facebook'?'Reactions':labels[key]}</th>)}</tr></thead>
          <tbody>{top.map(post=><tr key={String(field(post,'id'))}>
            <th scope="row"><bdi>{String(field(post,'title'))}</bdi>
              <span aria-hidden="true" className={styles.contentBar} style={{inlineSize:highest ? (numberAt(post,rank) ?? 0)/highest*100+'%' : 0}}/></th>
            {columns.map(key=><td key={key}>{display(numberAt(post,key))}</td>)}
          </tr>)}</tbody>
        </FixedTable> : <p className={styles.socialNote}>No matching content in this observation.</p>}
        </section>
        </div>
        {history && <SocialTrend series={[history]} history/>}
        <footer className={styles.method}>
          <p className={styles.socialNote}>Observed {formatPortalTime(current.observed_at)} Cairo.
            {previous?' Changes since '+formatPortalDate(previous.day)+' in the previous period.':' No observation in the previous period.'}</p>
          <p className={styles.socialNote}>{previousObserved} of {range.size} days observed in the previous period.
            {paid?' Trends include only observations in the current account currency.':''}</p>
          <details><summary>About these figures <ChevronDown size={15} aria-hidden="true"/></summary>
          {imported ? <p className={styles.socialNote}>Imported from saved Meta observations. Only measured account totals are available.</p> : paid ? <p className={styles.socialNote}>Paid delivery in {String(field(metrics,'currency')??'an unavailable currency')},
            {' '}{String(field(metrics,'start')??'')} – {String(field(metrics,'end')??'')} in the ad account’s timezone.</p> :
            provider!=='tiktok' && <p className={styles.socialNote}>Followers and posts are totals. Other figures cover one provider day
              {typeof periodEnd==='string'?' ending '+periodEnd:''} and may include promoted distribution.</p>}
        {Array.isArray(countries) && countries.length>0 && <p className={styles.socialNote}>Follower countries in the last 30 days: {countries.map(row=>
          String(field(row,'country'))+' '+display(numberAt(row,'followers'))).join(', ')}</p>}
        {paid && <p className={styles.socialNote}>Conversions by type: {Array.isArray(conversions)&&conversions.length>0?conversions.map(row=>
          String(field(row,'type'))+' '+display(numberAt(row,'count'))).join(', '):'Unavailable'}</p>}
          </details>
        </footer>
      </>}
    </section>
  </>
}
