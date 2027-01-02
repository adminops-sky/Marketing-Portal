'use client'

import Link from 'next/link'
import { memo, useEffect, useRef, useState, useTransition, type ReactNode, type Ref } from 'react'
import { ArrowUpRight, Search } from 'lucide-react'
import { Empty, Field } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { connectionLost } from '@/lib/connection-lost'
import { dayText, portalWallTime } from '@/lib/portal-time'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { addPage, allPages, newSearch, searchCountries, type Business, type Results } from './business-search'
import { BusinessSetup, useBusinessSetup } from './business-setup'
import { addBusiness, findBusinesses } from './businesses-actions'

/** `lead` is empty when this person may not open it. */
type Lead = { already: boolean; lead: string | null }

const zone = 'Africa/Cairo'
/** The pressed button is gone when its answer shows, so the keyboard goes on from here. Whoever moved on already keeps their place. */
const takeFocus = (node: HTMLElement | null) => { if (document.activeElement === document.body) node?.focus() }
const counted = (value: number, one: string, many: string) => value.toLocaleString('en')+' '+(value === 1 ? one : many)

const named = (country: string) => country === 'ALL' ? 'any country' : (/^(United|Netherlands|Philippines|Bahamas|Gambia|Maldives)|(Islands|Republic|Territor(y|ies))$/.test(searchCountries[country]) ? 'the ' : '')+searchCountries[country]

function running({ ads, since }: Business) {
  const thisYear = since && portalWallTime(since).day.slice(0,4) === portalWallTime(new Date()).day.slice(0,4)
  return counted(ads.length,'ad','ads')+(since ? ', running since '+dayText(since,zone,{ year:!thisYear }) : '')
}

/** `known` is the lead that is already there, and null when this person may not open it. `first` is the first business that "More results" brought. */
const Row = memo(function Row({ wid, business, first, known }: { wid: string; business: Business; first: boolean; known?: string | null }) {
  const [added,setAdded] = useState<Lead>()
  const [error,setError] = useState('')
  const [pending,start] = useTransition()
  const { page, name, kind, likes, text, word, country } = business
  const lead = added ?? (known !== undefined ? { already:true, lead:known } : undefined)
  const add = () => start(async () => {
    const answer = await addBusiness(wid,{ page, name, word }).catch(problem => ({ error:connectionLost(problem) }))
    setError('error' in answer ? answer.error : '')
    if (!('error' in answer)) setAdded(answer)
  })
  const open = lead?.lead && workspaceViewPath(wid,'crmLeads')+'?lead='+lead.lead
  return <li className="grid gap-1 border-t p-4 text-sm first:border-t-0 nth-[n+31]:[contain-intrinsic-block-size:auto_9rem] nth-[n+31]:[content-visibility:auto]">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 tabIndex={-1} ref={first ? takeFocus : undefined} className="min-w-0 text-base font-semibold [overflow-wrap:anywhere]"><bdi>{name}</bdi></h2>
      <p className="text-muted-foreground"><bdi>{kind}</bdi>{kind && likes !== null && ' · '}{likes !== null && counted(likes,'like','likes')}</p>
    </div>
    <p className="text-muted-foreground">{running(business)}</p>
    {text && <p dir="auto" className="w-fit max-w-[min(100%,80ch)] [overflow-wrap:anywhere]">“{text}”</p>}
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
      <a className="quiet-link" target="_blank" rel="noreferrer" href={'https://www.facebook.com/'+page} aria-label={'Open page of '+name}>Open page <ArrowUpRight size={14} aria-hidden="true"/></a>
      <a className="quiet-link" target="_blank" rel="noreferrer" aria-label={'See ads of '+name}
        href={'https://www.facebook.com/ads/library/?active_status=active&ad_type=all&media_type=all&search_type=page&country='+country+'&view_all_page_id='+page}>See ads <ArrowUpRight size={14} aria-hidden="true"/></a>
      {!lead && <Button type="button" variant="outline" size="lg" className="w-full sm:ms-auto sm:w-auto" disabled={pending} onClick={add}
        aria-label={'Add as lead, '+name}>{pending ? 'Adding' : 'Add as lead'}</Button>}
      <span role="status" tabIndex={-1} ref={added ? takeFocus : undefined} className="ms-auto empty:hidden">
        {/* A new tab, because the results of a paid search are gone when this page closes. */}
        {lead && (open ? <>{lead.already ? 'Already a lead' : 'Added'}, <Link className="quiet-link" prefetch={false} target="_blank" href={open}>{lead.already ? 'open it' : 'open lead'}</Link></>
          : lead.already ? 'Already a lead' : 'Added. A colleague got this lead.')}</span>
    </div>
    {error && <p role="alert" className="action-error">{error}</p>}
  </li>
})

/** What the button costs, beside its word instead of inside the sentence. */
const Price = ({ children }: { children: string }) => <span className="ms-1 border-s border-current/30 ps-2.5 font-normal">{children}</span>

export function Businesses({ wid, me }: { wid: string; me: string }) {
  const [results,setResults] = useState<Results>()
  const [leads,setLeads] = useState<Record<string,string | null>>({})
  const [problem,setProblem] = useState<{ error: string; link?: string }>()
  // `own` says that the results on the page are of this run, and no longer of the search before it.
  const [run,setRun] = useState({ on:false, deep:false, own:false, stopped:false })
  const [added,setAdded] = useState<string>()
  const [deep,setDeep] = useState(false)
  const [reach,setReach] = useState({ words:'one', countries:'one', credits:'50' })
  const { setup, change } = useBusinessSetup(wid,me)
  const field = useRef<HTMLInputElement>(null)
  const stop = useRef(false)
  const panel = useRef<HTMLElement>(null)
  // Lists that failed go last in the next search, so a country or word that is always refused cannot keep the others from being read.
  const failed = useRef(new Set<string>())

  const deepRun = run.on && run.deep
  const losing = deepRun || !!(results?.deep && results.businesses.length)
  useEffect(() => {
    if (!losing) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    addEventListener('beforeunload',warn)
    return () => removeEventListener('beforeunload',warn)
  },[losing])
  // Another page of the portal ends the run, so it uses no more credits.
  useEffect(() => () => { stop.current = true },[])

  /** Reads page after page, one at a time, until `limit` credits are used. An error ends it too, because a repeated request can cost a credit again. */
  async function read(search: Results, limit: number, own: boolean) {
    stop.current = false
    setProblem(undefined)
    setAdded(undefined)
    setRun({ on:true, deep:search.deep, own, stopped:false })
    let now = search
    for (let used = 0; used < limit && now.waiting.length && !stop.current;) {
      const [line,...others] = now.waiting
      const answer = await findBusinesses(wid,{ word:line.word, country:line.country, cursor:line.cursor })
        .catch(error => ({ error:error instanceof TypeError ? connectionLost(error) : 'The search was interrupted. It may have used a credit. Try again.', credits:1 }))
      const credits = answer.credits ?? 0
      used += Math.max(1,credits)
      if (answer.error !== undefined) {
        setProblem(answer)
        // Nothing read yet means that the results of the search before stay. Otherwise another line goes first next time, because this one can fail again.
        failed.current.add(line.word+'\n'+line.country)
        if (now.pages) setResults({ ...now, credits:now.credits+credits, waiting:[...others,line] })
        break
      }
      const before = now
      now = addPage(now,{ ...answer, credits })
      setResults(now)
      setLeads(old => before.pages ? { ...old, ...answer.leads } : answer.leads)
      if (own && !now.deep) setAdded(now.businesses[before.businesses.length]?.page)
      setRun(old => ({ ...old, own:true }))
    }
    // Stop goes away with the run, so the keyboard stays in the panel. Not on Continue, which costs credits.
    if (!stop.current && panel.current?.contains(document.activeElement)) panel.current.focus({ preventScroll:true })
    setRun(old => ({ ...old, on:false }))
  }

  const businesses = results?.businesses ?? []
  const allWords = deep && reach.words === 'all' && setup.words.length > 0, everyCountry = deep && reach.countries === 'all' && setup.countries.length > 0
  const limit = Math.min(200,Math.max(1,Math.trunc(Number(reach.credits)) || 50))
  const upTo = 'up to '+counted(limit,'credit','credits'), price = deep ? upTo : '1 credit'
  // A new search hides the old results until it brings new ones. A refused one gives them back, because they are paid for.
  const fresh = run.on && !run.own
  const searching = run.on && !(run.deep && run.own && businesses.length)
  const nothing = results && !businesses.length && (!results.deep ? 'No active ads for this word in '+named(results.country) : results.waiting.length ? 'No businesses found yet' : 'No active ads for this search')
  const hint = 'Try another word, or the same word in English.'
  const cut = results?.cut && 'A search ends near 1,500 ads for one word in one country. Another word or country finds more.'
  const message = problem && <p role="alert" className="action-error">{problem.error} {problem.link && <Link className="quiet-link" href={problem.link}>Open Integrations</Link>}</p>
  const inPanel = run.on ? run.deep : !!results?.deep
  return <>
    <PageHeading title="Find businesses" description="Search for businesses that pay for ads on Facebook and Instagram."
      action={<BusinessSetup {...{ wid, setup, change }}/>}/>
    <form className="panel grid items-end gap-x-3 gap-y-4 p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]" onSubmit={event => {
      event.preventDefault()
      const search = newSearch(allWords ? setup.words : [field.current!.value],everyCountry ? setup.countries : [setup.country],deep)
      const late = (line: { word: string; country: string }) => Number(failed.current.has(line.word+'\n'+line.country))
      read({ ...search, waiting:search.waiting.toSorted((a,b) => late(a)-late(b)) },deep ? limit : 1,false)
    }}>
      <Field label="Market word"><Input ref={field} name="word" type="search" dir="auto" required disabled={allWords} minLength={2} maxLength={80} autoComplete="off"/></Field>
      <FormSelect label="Country" name="country" value={setup.country} disabled={everyCountry} onValueChange={country => change({ country })}
        options={[...setup.countries,'ALL'].map(value => ({ value, label:searchCountries[value] }))}/>
      <Button type="submit" size="lg" disabled={run.on} aria-label={run.on ? undefined : 'Search, '+price}><Search aria-hidden="true"/>{run.on ? 'Searching' : <>Search<Price>{price}</Price></>}</Button>
      {/* A word only fills the field. The search itself costs a credit, so it stays a step of its own. */}
      {setup.words.length > 0 && <div className="flex flex-wrap items-center gap-2 sm:col-span-full" role="group" aria-label="Your words">
        <span className="me-1 text-xs text-muted-foreground" aria-hidden="true">Your words</span>
        {setup.words.map(word => <Button key={word} type="button" variant="outline" size="sm" disabled={allWords} className="h-auto min-h-7 max-w-full whitespace-normal text-start [overflow-wrap:anywhere]" onClick={() => { if (field.current) { field.current.value = word;field.current.focus() } }}><bdi>{word}</bdi></Button>)}
      </div>}
      <div className="grid gap-1 sm:col-span-full">
        <label className="flex w-fit items-center gap-2 text-sm font-medium"><input type="checkbox" checked={deep} aria-describedby="deep-search" onChange={event => setDeep(event.target.checked)}/>Deep search</label>
        <p id="deep-search" className="text-xs text-muted-foreground">Reads page after page by itself. Each page uses 1 credit.</p>
      </div>
      {deep && <div className="grid items-start gap-x-3 gap-y-4 sm:col-span-full sm:grid-cols-3">
        <FormSelect label="Words" value={allWords ? 'all' : 'one'} onValueChange={words => setReach({ ...reach, words })}
          options={[{ value:'one', label:'This word' },{ value:'all', label:'All my words ('+setup.words.length+')', disabled:!setup.words.length }]}/>
        <FormSelect label="Countries" value={everyCountry ? 'all' : 'one'} onValueChange={countries => setReach({ ...reach, countries })}
          options={[{ value:'one', label:'This country' },{ value:'all', label:'All my countries ('+setup.countries.length+')', disabled:!setup.countries.length }]}/>
        <Field label="Credits to use at most"><Input type="number" inputMode="numeric" required min={1} max={200} value={reach.credits} onChange={event => setReach({ ...reach, credits:event.target.value })}/></Field>
      </div>}
    </form>
    {!run.own && message && <div className="mt-4">{message}</div>}
    {inPanel && <DeepProgress ref={panel} results={fresh ? undefined : results} on={run.on} stopped={run.stopped} failed={!!problem}>
      {cut && !fresh && <p className="text-sm text-muted-foreground">{cut}</p>}
      {run.own && message}
      {deepRun ? <Button key="stop" ref={takeFocus} type="button" variant="outline" size="lg" className="w-full sm:w-fit" disabled={run.stopped}
        onClick={() => { stop.current = true;setRun(old => ({ ...old, stopped:true })) }}>{run.stopped ? 'Stopping' : 'Stop'}</Button>
        : results && results.waiting.length > 0 && <Button key="continue" ref={run.stopped ? takeFocus : undefined} type="button" variant="outline" size="lg" className="w-full sm:w-fit"
          aria-label={'Continue, '+upTo} onClick={() => read(results,limit,true)}>Continue<Price>{upTo}</Price></Button>}
    </DeepProgress>}
    <section className="mt-4 grid gap-3" aria-label="Businesses found" aria-busy={run.on || undefined}>
      <p role="status" className={businesses.length && !fresh ? 'text-sm text-muted-foreground' : 'sr-only'}>{searching ? 'Searching' : nothing ? nothing+'. '+hint
        : businesses.length > 0 && counted(businesses.length,'business','businesses')+' from '+counted(businesses.reduce((sum,item) => sum+item.ads.length,0),'ad','ads')}</p>
      {businesses.length > 0 && <ul className="panel" hidden={fresh}>{businesses.map(item => <Row key={item.page} wid={wid} business={item} first={item.page === added} known={leads[item.page]}/>)}</ul>}
      {searching ? Array.from({ length:3 },(_,row) => <Skeleton key={row} className="h-28 w-full" aria-hidden="true"/>)
        : !results ? !problem && <div className="panel"><Empty title="Type a market word">Arabic and English find different businesses. Results are not saved, only the ones you add.</Empty></div>
        : nothing ? <div className="panel"><Empty title={nothing}>{hint}</Empty></div>
        : !results.waiting.length && !(results.deep && cut) && <p className="text-sm text-muted-foreground">{cut || (results.deep ? 'No more businesses for this search.' : 'No more businesses for this word.')}</p>}
      {run.own && !run.deep && message}
      {results && !results.deep && results.waiting.length > 0 && !fresh && <div><Button type="button" variant="outline" size="lg" className="w-full sm:w-auto" disabled={run.on} aria-label={run.on ? undefined : 'More results, 1 credit'}
        onClick={() => read(results,1,true)}>{run.on ? 'Searching' : <>More results<Price>1 credit</Price></>}</Button></div>}
    </section>
  </>
}

/** How far a deep search is. `results` is empty until its first page is there. */
function DeepProgress({ ref, results, on, stopped, failed, children }: { ref: Ref<HTMLElement>; results?: Results; on: boolean; stopped: boolean; failed: boolean; children: ReactNode }) {
  const all = results && results.waiting.length > 0 && allPages(results)
  const next = on ? stopped ? 'It stops after the page that is on its way.' : 'Keep this page open.'
    : !results?.waiting.length || failed ? '' : stopped ? 'Stopped.' : 'This run used its credits.'
  return <section ref={ref} tabIndex={-1} className="panel mt-4 grid gap-3 p-4" aria-label="Deep search">
    <p role="status" className="text-sm">{results ? 'Read '+(all ? results.pages.toLocaleString('en')+' of about '+counted(all,'page','pages') : counted(results.pages,'page','pages'))
      +', '+counted(results.credits,'credit','credits')+' used.' : 'Reading the first page.'} {next}</p>
    {results && all && <Progress max={all} value={results.pages} aria-label="Pages read"/>}
    {children}
  </section>
}
