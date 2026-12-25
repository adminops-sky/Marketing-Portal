'use client'

import { Dialog } from '@base-ui/react/dialog'
import { Search, X } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useRef, useState } from 'react'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { SearchKind, SearchPage, SearchResult } from './contracts'
import styles from './search-palette.module.css'

const categories = [
  { value:'all',label:'All' }, { value:'feature',label:'Features' },
  { value:'task',label:'Tasks' }, { value:'client',label:'Clients' }, { value:'project',label:'Projects' },
] as const
const resultLabels = { feature:'Feature',task:'Task',client:'Client',project:'Project' } as const
const responseSchema = z.object({
  results:z.array(z.object({
    kind:z.enum(['feature','task','client','project']),
    id:z.string(),title:z.string(),
    href:z.string().regex(/^\/(?![\/\\])[^\\\p{Cc}]*$/u),
    subtitle:z.string().optional(),
  })).max(50),
  nextCursor:z.string().optional(),partial:z.boolean().optional(),
})
type LoadedPage = SearchPage & { signature:string;error?:boolean }

export function SearchPalette({ workspace }: { workspace?:string }) {
  const [open,setOpen] = useState(false)
  const [query,setQuery] = useState('')
  const [category,setCategory] = useState<SearchKind|'all'>('all')
  const [loaded,setLoaded] = useState<LoadedPage>()
  const [retry,setRetry] = useState(0)
  const [index,setIndex] = useState(-1)
  const [paging,setPaging] = useState(false)
  const more = useRef<AbortController|null>(null)
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const router = useRouter()
  const term = query.trim()
  const signature = JSON.stringify([workspace,term,category,retry])
  const visible = loaded?.signature===signature ? loaded : undefined
  const results = visible?.results ?? []
  const selected = index>=0 ? results[index] : undefined
  const tooShort = term.length===1
  const onlyFeatures = !workspace && category!=='all' && category!=='feature'

  function setVisible(value:boolean) {
    setOpen(value)
    if (!value) {
      more.current?.abort()
      setPaging(false)
      setLoaded(undefined)
      setIndex(-1)
      setQuery('')
      setCategory('all')
    }
  }

  useEffect(()=>{
    const shortcut = (event:KeyboardEvent) => {
      if (typeof event.key!=='string' || event.key.toLowerCase()!=='k' || (!event.metaKey && !event.ctrlKey) || event.altKey || event.repeat) return
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select'))) return
      if (event.defaultPrevented) return
      event.preventDefault()
      setOpen(true)
    }
    window.addEventListener('keydown',shortcut)
    return ()=>window.removeEventListener('keydown',shortcut)
  },[])

  useEffect(()=>{
    if (!open || tooShort || onlyFeatures) return
    const abort = new AbortController()
    const timer = window.setTimeout(async ()=>{
      try {
        const page = await readPage(workspace,term,category,abort.signal)
        if (!abort.signal.aborted) setLoaded({...page,signature})
      } catch {
        if (!abort.signal.aborted) setLoaded({signature,error:true,results:[]})
      }
    }, term ? 300 : 0)
    return ()=>{
      window.clearTimeout(timer)
      abort.abort()
      more.current?.abort()
    }
  },[category,onlyFeatures,open,signature,term,tooShort,workspace])

  useEffect(()=>{
    if (selected) document.getElementById(listId+'-'+index)?.scrollIntoView({block:'nearest'})
  },[index,listId,selected])

  async function nextPage() {
    const cursor = visible?.nextCursor
    if (!cursor || more.current) return
    const abort = new AbortController()
    more.current = abort
    setPaging(true)
    try {
      const page = await readPage(workspace,term,category,abort.signal,cursor)
      if (!abort.signal.aborted) setLoaded(current=>{
        if (current?.signature!==signature) return current
        const unique = new Map([...current.results,...page.results].map(result=>[result.kind+':'+result.id,result]))
        return { ...page,signature,results:[...unique.values()] }
      })
    } catch {
      if (!abort.signal.aborted) setLoaded(current=>current?.signature===signature ? {...current,error:true} : current)
    } finally {
      if (more.current===abort) {
        more.current=null
        setPaging(false)
      }
    }
  }

  function choose(result:SearchResult) {
    setVisible(false)
    router.push(result.href)
  }

  return <Dialog.Root open={open} onOpenChange={setVisible}>
    <Dialog.Trigger render={<Button ref={trigger} type="button" variant="outline" className={styles.trigger} aria-label="Search" aria-keyshortcuts="Control+k Meta+k"/>}>
      <Search aria-hidden="true"/><span className={styles.triggerLabel}>Search</span>
      <kbd className={styles.shortcut} aria-hidden="true" data-shortcut="Ctrl / ⌘ K"/>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Backdrop className="overlay-backdrop fixed inset-0 z-50"/>
      <Dialog.Popup className={`overlay-surface ${styles.dialog}`} initialFocus={input} finalFocus={trigger}>
        <header className={styles.header}>
          <Dialog.Title>Search Marketing Portal</Dialog.Title>
          <Dialog.Close render={<Button type="button" size="icon" variant="ghost" aria-label="Close search"/>}>
            <X aria-hidden="true"/>
          </Dialog.Close>
        </header>
        <Input ref={input} aria-label="Search features or records" type="search" maxLength={120} value={query}
          autoComplete="off" role="combobox" aria-expanded={open} aria-controls={listId}
          aria-autocomplete="list" aria-activedescendant={selected ? listId+'-'+index : undefined}
          placeholder="Search features, tasks, clients or projects…"
          onChange={event=>{setQuery(event.target.value);setIndex(-1);setPaging(false);more.current?.abort()}}
          onKeyDown={event=>{
            if ((event.key==='ArrowDown'||event.key==='ArrowUp') && results.length) {
              event.preventDefault()
              setIndex(current=>event.key==='ArrowDown' ? (current+1)%results.length : (current<=0 ? results.length-1 : current-1))
            }
            if (event.key==='Enter' && (selected ?? results[0])) {
              event.preventDefault()
              choose(selected ?? results[0])
            }
          }}/>
        <div className={styles.categories} role="group" aria-label="Result category">
          {categories.map(({value,label})=><Button key={value} type="button" size="sm"
            variant={value===category?'secondary':'ghost'} aria-pressed={value===category}
            onClick={()=>{setCategory(value);setIndex(-1);setPaging(false);more.current?.abort()}}>{label}</Button>)}
        </div>
        <p className={styles.status} role="status">
          {onlyFeatures ? 'Open a workspace to search its records.'
            : tooShort ? 'Enter at least 2 characters.'
            : !visible ? 'Searching…'
            : visible.error ? 'Search could not load these results.'
            : visible.partial ? 'Some records are temporarily unavailable.'
            : results.length ? `${results.length} ${results.length===1?'result':'results'}` : 'No matches found.'}
        </p>
        <ul id={listId} className={styles.results} role="listbox" aria-label="Search results">
          {results.map((result,position)=><li key={result.kind+':'+result.id} role="presentation">
            <Link id={listId+'-'+position} role="option" aria-selected={position===index} tabIndex={-1} prefetch={false}
              className={styles.result} href={result.href} onClick={event=>{
                if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) setVisible(false)
              }}>
              <bdi>{result.title}</bdi><small>{resultLabels[result.kind]}</small>
            </Link>
          </li>)}
        </ul>
        {(visible?.error || visible?.partial || visible?.nextCursor) && <footer className={styles.footer}>
          {visible.error || visible.partial ? <Button type="button" variant="outline" onClick={()=>setRetry(value=>value+1)}>Retry</Button>
            : <Button type="button" variant="outline" disabled={paging} onClick={()=>void nextPage()}>
              {paging ? 'Loading…' : 'More results'}
            </Button>}
        </footer>}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}

async function readPage(workspace:string|undefined,query:string,kind:SearchKind|'all',signal:AbortSignal,cursor?:string):Promise<SearchPage> {
  const params = new URLSearchParams({q:query,kind})
  if (workspace) params.set('workspace',workspace)
  if (cursor) params.set('cursor',cursor)
  const response = await fetch('/api/search?'+params,{signal,cache:'no-store'})
  if (!response.ok) throw new Error('Search unavailable')
  return responseSchema.parse(await response.json())
}
