'use client'

import Link from 'next/link'
import { useRef, useState, useTransition } from 'react'
import { ArrowUpRight, Search } from 'lucide-react'
import { Empty, Field } from '@/components/fields'
import { PageHeading } from '@/components/page-heading'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { connectionLost } from '@/lib/connection-lost'
import { dayText, portalWallTime } from '@/lib/portal-time'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { mergeBusinesses, searchCountries, type Business, type SearchCountry } from './business-search'
import { BusinessSetup, useBusinessSetup } from './business-setup'
import { addBusiness, findBusinesses } from './businesses-actions'

/** `added` is the first business that "More results" brought. */
type Results = { word: string; country: SearchCountry; businesses: Business[]; cursor: string | null; added?: string }
/** `lead` is empty when this person may not open it. */
type Lead = { already: boolean; lead: string | null }

const zone = 'Africa/Cairo'
/** The pressed button is gone when its answer shows, so the keyboard goes on from here. Whoever moved on already keeps their place. */
const takeFocus = (node: HTMLElement | null) => { if (document.activeElement === document.body) node?.focus() }
const counted = (value: number, one: string, many: string) => value.toLocaleString('en')+' '+(value === 1 ? one : many)

function running({ ads, since }: Business) {
  const thisYear = since && portalWallTime(since).day.slice(0,4) === portalWallTime(new Date()).day.slice(0,4)
  return counted(ads,'ad','ads')+(since ? ', running since '+dayText(since,zone,{ year:!thisYear }) : '')
}

function Row({ wid, business, results, known }: { wid: string; business: Business; results: Results; known?: Lead }) {
  const [added,setAdded] = useState<Lead>()
  const [error,setError] = useState('')
  const [pending,start] = useTransition()
  const { page, name, kind, likes, text } = business
  const lead = added ?? known
  const add = () => start(async () => {
    const answer = await addBusiness(wid,{ page, name, word:results.word }).catch(problem => ({ error:connectionLost(problem) }))
    setError('error' in answer ? answer.error : '')
    if (!('error' in answer)) setAdded(answer)
  })
  const open = lead?.lead && workspaceViewPath(wid,'crmLeads')+'?lead='+lead.lead
  return <li className="grid gap-1 border-t p-4 text-sm first:border-t-0">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 tabIndex={-1} ref={page === results.added ? takeFocus : undefined} className="min-w-0 text-base font-semibold [overflow-wrap:anywhere]"><bdi>{name}</bdi></h2>
      <p className="text-muted-foreground"><bdi>{kind}</bdi>{kind && likes !== null && ' · '}{likes !== null && counted(likes,'like','likes')}</p>
    </div>
    <p className="text-muted-foreground">{running(business)}</p>
    {text && <p dir="auto" className="w-fit max-w-[min(100%,80ch)] [overflow-wrap:anywhere]">“{text}”</p>}
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
      <a className="quiet-link" target="_blank" rel="noreferrer" href={'https://www.facebook.com/'+page} aria-label={'Open page of '+name}>Open page <ArrowUpRight size={14} aria-hidden="true"/></a>
      <a className="quiet-link" target="_blank" rel="noreferrer" aria-label={'See ads of '+name}
        href={'https://www.facebook.com/ads/library/?active_status=active&ad_type=all&media_type=all&search_type=page&country='+results.country+'&view_all_page_id='+page}>See ads <ArrowUpRight size={14} aria-hidden="true"/></a>
      {!lead && <Button type="button" variant="outline" size="lg" className="w-full sm:ms-auto sm:w-auto" disabled={pending} onClick={add}
        aria-label={'Add as lead, '+name}>{pending ? 'Adding' : 'Add as lead'}</Button>}
      <span role="status" tabIndex={-1} ref={added ? takeFocus : undefined} className="ms-auto empty:hidden">
        {/* A new tab, because the results of a paid search are gone when this page closes. */}
        {lead && (open ? <>{lead.already ? 'Already a lead' : 'Added'}, <Link className="quiet-link" prefetch={false} target="_blank" href={open}>{lead.already ? 'open it' : 'open lead'}</Link></>
          : lead.already ? 'Already a lead' : 'Added. A colleague got this lead.')}</span>
    </div>
    {error && <p role="alert" className="action-error">{error}</p>}
  </li>
}

/** What the button costs, beside its word instead of inside the sentence. */
const Price = () => <span className="ms-1 border-s border-current/30 ps-2.5 font-normal">1 credit</span>

export function Businesses({ wid, me }: { wid: string; me: string }) {
  const [results,setResults] = useState<Results>()
  const [leads,setLeads] = useState<Record<string,string | null>>({})
  const [problem,setProblem] = useState<{ error: string; link?: string }>()
  const [more,setMore] = useState(false)
  const [pending,start] = useTransition()
  const { setup, change } = useBusinessSetup(wid,me)
  const field = useRef<HTMLInputElement>(null)

  function search(word: string, country: SearchCountry, before?: Results) {
    setProblem(undefined)
    setMore(!!before)
    start(async () => {
      const answer = await findBusinesses(wid,{ word, country, cursor:before?.cursor ?? null }).catch(error => ({ error:connectionLost(error) }))
      if (answer.error !== undefined) return setProblem(answer)
      setLeads(old => before ? { ...old, ...answer.leads } : answer.leads)
      const businesses = mergeBusinesses(before?.businesses ?? [],answer.businesses)
      setResults({ word, country, businesses, cursor:answer.cursor, added:before && businesses[before.businesses.length]?.page })
    })
  }

  const businesses = results?.businesses ?? []
  const nothing = results && !businesses.length && 'No active ads for this word in '+(results.country === 'AE' ? 'the ' : '')+searchCountries[results.country]
  const hint = 'Try another word, or the same word in English.'
  // A new search hides the old results until it brings new ones. A refused one gives them back, because they are paid for.
  const fresh = pending && !more
  const message = problem && <p role="alert" className="action-error">{problem.error} {problem.link && <Link className="quiet-link" href={problem.link}>Open Integrations</Link>}</p>
  return <>
    <PageHeading title="Find businesses" description="Search for businesses that pay for ads on Facebook and Instagram."
      action={<BusinessSetup {...{ wid, setup, change }}/>}/>
    <form className="panel grid items-end gap-x-3 gap-y-4 p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]" onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      search(String(data.get('word')),data.get('country') as SearchCountry)
    }}>
      <Field label="Market word"><Input ref={field} name="word" type="search" dir="auto" required minLength={2} maxLength={80} autoComplete="off"/></Field>
      <FormSelect label="Country" name="country" value={setup.country} onValueChange={country => change({ country:country as SearchCountry })} options={Object.entries(searchCountries).map(([value,label]) => ({ value, label }))}/>
      <Button type="submit" size="lg" disabled={pending} aria-label={pending ? undefined : 'Search, 1 credit'}><Search aria-hidden="true"/>{pending ? 'Searching' : <>Search<Price/></>}</Button>
      {/* A word only fills the field. The search itself costs a credit, so it stays a step of its own. */}
      {setup.words.length > 0 && <div className="flex flex-wrap items-center gap-2 sm:col-span-full" role="group" aria-label="Your words">
        <span className="me-1 text-xs text-muted-foreground" aria-hidden="true">Your words</span>
        {setup.words.map(word => <Button key={word} type="button" variant="outline" size="sm" className="h-auto min-h-7 max-w-full whitespace-normal text-start [overflow-wrap:anywhere]" onClick={() => { if (field.current) { field.current.value = word;field.current.focus() } }}><bdi>{word}</bdi></Button>)}
      </div>}
    </form>
    {!more && message && <div className="mt-4">{message}</div>}
    <section className="mt-4 grid gap-3" aria-label="Businesses found" aria-busy={pending || undefined}>
      <p role="status" className={businesses.length && !fresh ? 'text-sm text-muted-foreground' : 'sr-only'}>{pending ? 'Searching' : nothing ? nothing+'. '+hint
        : businesses.length > 0 && counted(businesses.length,'business','businesses')+' from '+counted(businesses.reduce((sum,item) => sum+item.ads,0),'ad','ads')}</p>
      {businesses.length > 0 && results && <ul className="panel" hidden={fresh}>{businesses.map(item => <Row key={item.page} wid={wid} business={item} results={results}
        known={Object.hasOwn(leads,item.page) ? { already:true, lead:leads[item.page] } : undefined}/>)}</ul>}
      {pending ? Array.from({ length:3 },(_,row) => <Skeleton key={row} className="h-28 w-full" aria-hidden="true"/>)
        : !results ? !problem && <div className="panel"><Empty title="Type a market word">Arabic and English find different businesses. Results are not saved, only the ones you add.</Empty></div>
        : nothing ? <div className="panel"><Empty title={nothing}>{hint}</Empty></div>
        : !results.cursor && <p className="text-sm text-muted-foreground">No more businesses for this word.</p>}
      {more && message}
      {results?.cursor && !fresh && <div><Button type="button" variant="outline" size="lg" className="w-full sm:w-auto" disabled={pending} aria-label={pending ? undefined : 'More results, 1 credit'}
        onClick={() => search(results.word,results.country,results)}>{pending ? 'Searching' : <>More results<Price/></>}</Button></div>}
    </section>
  </>
}
