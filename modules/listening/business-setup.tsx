'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, useTransition } from 'react'
import { Plus, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import { Field } from '@/components/fields'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { connectionLost } from '@/lib/connection-lost'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { joinWords, searchCountries, wordLimit } from './business-search'
import { suggestMarketWords } from './businesses-actions'

/** `country` is the one chosen on the page: one of `countries`, or ALL. */
type Setup = { about: string; country: string; countries: string[]; words: string[] }
const startCountries = ['EG','SA','AE']
type Change = (part: Partial<Setup> | ((now: Setup) => Partial<Setup>)) => void

/** How one person searches in one workspace.
    shortcut: it stays in this browser, so colleagues do not share it. Store it in the workspace once a team wants one list. */
export function useBusinessSetup(wid: string, me: string) {
  const [setup,setSetup] = useState<Setup>({ about:'', country:'EG', countries:startCountries, words:[] })
  // The AI answers seconds later. By then the setup of the press is old, so every change starts from the newest one.
  const latest = useRef(setup)
  const name = 'find-businesses-v1:'+wid+':'+me
  useEffect(() => {
    function read() {
      try {
        const { about, country, countries, words } = JSON.parse(localStorage.getItem(name) ?? '{}')
        latest.current = { about:typeof about === 'string' ? about : '', country,
          // A setup from before this list has none.
          countries:Array.isArray(countries) ? [...new Set(countries)].filter(code => code !== 'ALL' && Object.hasOwn(searchCountries,code)) : startCountries,
          words:Array.isArray(words) ? joinWords(...words.filter(word => typeof word === 'string')) : [] }
        setSetup(latest.current)
      } catch { /* Private browsing or an unreadable value: start empty. */ }
    }
    read()
    const other = (event: StorageEvent) => { if (event.key === name) read() }
    window.addEventListener('storage',other)
    return () => window.removeEventListener('storage',other)
  },[name])
  const change: Change = part => {
    latest.current = { ...latest.current, ...(typeof part === 'function' ? part(latest.current) : part) }
    setSetup(latest.current)
    try { localStorage.setItem(name,JSON.stringify(latest.current)) } catch { /* It lasts for this visit. */ }
  }
  const { country, countries } = setup
  return { setup:{ ...setup, country:country === 'ALL' || countries.includes(country) ? country : countries[0] ?? 'ALL' }, change }
}

function Removable({ items, name = item => item, remove }: { items: string[]; name?: (item: string) => string; remove: (item: string) => void }) {
  return <ul className="divide-y border-y">{items.map(item => <li key={item} className="flex items-center justify-between gap-3 py-1">
    <bdi className="min-w-0 [overflow-wrap:anywhere]">{name(item)}</bdi>
    <Button type="button" variant="ghost" size="icon" aria-label={'Remove '+name(item)} onClick={event => {
      // The pressed button goes away, so the keyboard moves on to the row beside it.
      const row = event.currentTarget.closest('li')
      ;(row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector('button')?.focus()
      remove(item)
    }}><X aria-hidden="true"/></Button>
  </li>)}</ul>
}

export function BusinessSetup({ wid, setup, change }: { wid: string; setup: Setup; change: Change }) {
  const { about, country, countries, words } = setup
  const [problem,setProblem] = useState<{ error: string; link?: string }>()
  const [said,setSaid] = useState('')
  // A word that is not added yet is still in the field when the drawer opens again.
  const [draft,setDraft] = useState('')
  const [pending,start] = useTransition()
  const full = words.length >= wordLimit
  const suggest = () => start(async () => {
    setProblem(undefined)
    setSaid('')
    const answer = await suggestMarketWords(wid,{ about, countries:country === 'ALL' && countries.length ? countries : [country] }).catch(error => ({ error:connectionLost(error) }))
    if (answer.error !== undefined) return setProblem(answer)
    let more = 0
    change(now => {
      const next = joinWords(...now.words,...answer.words)
      more = next.length-now.words.length
      return { words:next }
    })
    setSaid(more ? more+(more === 1 ? ' word added.' : ' words added.')+' Remove the ones you do not want.' : 'Your list already has these words.')
  })
  return <DetailSheet title="Set up Find businesses" description="Your own words, countries and description. They save by themselves, only in this browser." label={<><SlidersHorizontal aria-hidden="true"/>Set up</>}>
    <div className="grid gap-6">
      <section className="grid gap-3">
        <Field label="Businesses you look for">
          <Textarea dir="auto" rows={4} maxLength={500} value={about} aria-describedby="setup-about" onChange={event => change({ about:event.target.value })}/>
        </Field>
        <p id="setup-about" className="text-xs text-muted-foreground">What they sell, to whom, and how large they are. For example: family restaurants that deliver in New Cairo.</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="button" size="lg" aria-describedby="setup-ai" disabled={pending || full || about.trim().length < 10} onClick={suggest}><Sparkles aria-hidden="true"/>{pending ? 'Asking' : 'Suggest words with AI'}</Button>
          <span className="text-xs text-muted-foreground">For {country === 'ALL' && countries.length ? 'your countries' : searchCountries[country]}. Uses no search credit.</span>
        </div>
        <p id="setup-ai" className="text-xs text-muted-foreground">The button sends the description to your AI provider. What looks like a phone number or an email address is taken out first. Leave out names of people.</p>
        {problem && <p role="alert" className="action-error">{problem.error} {problem.link && <Link className="quiet-link" href={problem.link}>Open Integrations</Link>}</p>}
        <p role="status" className="text-xs text-muted-foreground empty:hidden">{said}</p>
      </section>
      <section className="grid gap-3 border-t pt-5" aria-labelledby="setup-words">
        <h3 id="setup-words" className="mb-0! text-sm font-semibold">Your market words <span className="font-normal text-muted-foreground tabular-nums">{words.length} of {wordLimit}</span></h3>
        {words.length > 0 ? <Removable items={words} remove={word => change({ words:words.filter(item => item !== word) })}/> : <p className="text-muted-foreground">No words yet. Add your own, or let AI suggest some.</p>}
        {/* A word that is typed here waits in the field, so closing the drawer has nothing to ask. */}
        <form className="flex items-end gap-2" onInput={event => event.stopPropagation()} onSubmit={event => {
          event.preventDefault()
          change({ words:joinWords(...words,draft.trim()) })
          setDraft('')
        }}>
          <div className="min-w-0 flex-1"><Field label="Add a word"><Input value={draft} onChange={event => setDraft(event.target.value)} dir="auto" required minLength={2} maxLength={80} pattern=".*\S.*\S.*" title="At least 2 letters" autoComplete="off" disabled={full}/></Field></div>
          <Button type="submit" variant="outline" size="lg" disabled={full}><Plus aria-hidden="true"/>Add</Button>
        </form>
      </section>
      <section className="grid gap-3 border-t pt-5" aria-labelledby="setup-countries">
        <h3 id="setup-countries" className="mb-0! text-sm font-semibold">Your countries <span className="font-normal text-muted-foreground tabular-nums">{countries.length}</span></h3>
        <p className="text-xs text-muted-foreground">Where the ads are shown, not where a business is based.</p>
        {countries.length > 0 ? <Removable items={countries} name={code => searchCountries[code]} remove={code => change({ countries:countries.filter(item => item !== code) })}/>
          : <p className="text-muted-foreground">No countries yet. A search then covers all countries.</p>}
        <FormSelect label="Add a country" value="" placeholder="Choose a country" onValueChange={code => change({ countries:[...countries,code] })}
          options={Object.entries(searchCountries).filter(([code]) => code !== 'ALL' && !countries.includes(code)).map(([value,label]) => ({ value, label }))}/>
      </section>
    </div>
  </DetailSheet>
}
