'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useOptimistic, useState, useTransition } from 'react'
import { ChevronDown, ClipboardPlus, Ellipsis, MessagesSquare, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { connectionLost } from '@/lib/connection-lost'
import type { BulkResult } from '@/lib/bulk'
import { workspaceAction } from '@/modules/workspace/actions'
import { changeRecords } from '@/modules/workspace/bulk-changes'
import { reviews } from '@/modules/workspace/contracts'
import type { Signal } from '@/modules/workspace/data'
import { RecordRemovalDialog } from '@/modules/workspace/record-controls'
import { removeListeningRecord } from './removal-actions'
import type { SignalAbilities } from './signal-access'
import { signalTopicLabel as capital, type SignalChoice } from './signal-labels'
import { classifyWorkRecord } from './work-classification-actions'
import s from './signal-record.module.css'

const statuses:SignalChoice[] = reviews.map(value=>({value,label:capital(value)}))

/** The word with its color beside it. A menu for people who may change it. */
function Choice({kind,name,value,options,pick}:{kind:string;name:string;value:string;options:SignalChoice[];pick?:(value:string)=>void}) {
  const current = options.find(option=>option.value===value) ?? {value,label:'Custom '+kind}
  const word = <>{current.color && <span aria-hidden="true" className="chart-key" style={{background:current.color}}/>}<bdi>{current.label}</bdi></>
  if (!pick) return <span className={s.choice} data-static>{word}</span>
  return <DropdownMenu>
    <DropdownMenuTrigger className={s.choice} aria-label={current.label+'. Change the '+kind+' of '+name}>{word}<ChevronDown size={14} aria-hidden="true"/></DropdownMenuTrigger>
    <DropdownMenuContent>{options.filter(option=>!option.retired || option.value===value).map(option=>
      <DropdownMenuItem key={option.value} className="menu-item" disabled={option.value===value} data-selected={option.value===value || undefined} onClick={()=>pick(option.value)}>
        {option.color && <span aria-hidden="true" className="chart-key" style={{background:option.color}}/>}<bdi>{option.label}</bdi>
      </DropdownMenuItem>)}</DropdownMenuContent>
  </DropdownMenu>
}

/** Both choices of one signal. Each is saved at once, and the page keeps its search, filters and place. */
export function useReview({wid,signal,name,sentiments,can}:{wid:string;signal:Signal;name:string;sentiments:SignalChoice[];can:SignalAbilities}) {
  const [shown,show] = useOptimistic({sentiment:signal.sentiment,status:signal.review_status})
  const [error,setError] = useState('')
  const [pending,start] = useTransition()
  const save = (change:Partial<typeof shown>) => start(async()=>{
    const next = {...shown,...change}
    setError('')
    show(next)
    const {failed,error}:BulkResult = await changeRecords(wid,'reviewSignals',[{id:signal.id,name,version:next.sentiment}],next.status)
      .catch(error=>({failed:[signal.id],error:connectionLost(error)}))
    if (failed.length) setError(error ?? 'Refresh the list and try again.')
    else toast.success('Review saved.')
  })
  return {error,pending,
    sentiment:<Choice kind="sentiment" name={name} value={shown.sentiment} options={sentiments} pick={can.review ? sentiment=>save({sentiment}) : undefined}/>,
    status:<Choice kind="status" name={name} value={shown.status} options={statuses} pick={can.review ? status=>save({status}) : undefined}/>}
}

/** Everything else a person may do with a signal: a menu in a row, and buttons on its own page. `back` is the address to return to. */
export function SignalActions({wid,signal,name,can,back,competitors,list,made}:{
  wid:string;signal:Signal;name:string;can:SignalAbilities;back:string
  /** The list of competitor posts, which has its own page and its own way to remove a post. */
  competitors?:boolean
  /** The list this signal's own page belongs to. The actions are buttons there, and removing the signal goes back to the list. */
  list?:string
  /** The task that was made from this signal. */
  made?:{id:string;title:string}|null
}) {
  const router = useRouter()
  const [working,setWorking] = useState('')
  const [error,setError] = useState('')
  const [pending,start] = useTransition()
  // Both end with a redirect that brings the message, so only a lost connection stays here.
  const run = (label:string,action:()=>Promise<unknown>) => start(async()=>{
    setError('')
    setWorking(label)
    try { await action() } catch (error) { setError(connectionLost(error)) }
  })
  const collect = () => {
    const form = new FormData()
    form.set('signal',signal.id)
    form.set('back',back)
    if (competitors) form.set('origin','competitors')
    return workspaceAction(wid,'collect-comments',form)
  }
  const items = [
    ...(can.collect ? [{label:'Collect comments',busy:'Collecting comments…',Icon:MessagesSquare,action:collect}] : []),
    ...(can.classify ? [{label:signal.ai_category_provider ? 'Classify again with AI' : 'Classify with AI',busy:'Classifying…',Icon:Sparkles,
      action:()=>classifyWorkRecord(wid,'competitor',signal.id,Object.fromEntries(new URLSearchParams(back)))}] : []),
  ]
  const tasks = '/w/'+wid+'/operations/tasks?', task = can.task && tasks+'create=1&signal='+signal.id+'#new-task'
  const surface = signal.sources.listening_purpose==='competitor' && signal.evidence_kind==='post' ? 'competitor' : 'signals'
  async function remove() {
    const refused = await removeListeningRecord(wid,surface,signal.id)
    if (!refused && list) router.push(list)
    return refused
  }
  return <>
    {pending && !list && <small role="status">{working}</small>}
    {task && !list && <Link href={task} aria-label={'Create task for '+name} className={buttonVariants({variant:'outline',size:'sm'})}><ClipboardPlus aria-hidden="true"/>Create task</Link>}
    {((list && (task || made)) || items.length>0 || can.remove) && <div className={s.actions} data-buttons={list ? '' : undefined}>{list ? <>
      {made && <Link href={tasks+'task='+made.id} className="quiet-link"><span>Task: <bdi>{made.title}</bdi></span></Link>}
      {task && <Link href={task} className={buttonVariants({variant:'outline',size:'lg'})}><ClipboardPlus aria-hidden="true"/>Create task</Link>}
      {items.map(({label,busy,Icon,action})=><Button key={label} type="button" variant="outline" size="lg" disabled={pending} onClick={()=>run(busy,action)}>
        <Icon aria-hidden="true"/>{pending && working===busy ? busy : label}</Button>)}
    </> : items.length>0 && <DropdownMenu>
      <DropdownMenuTrigger disabled={pending} className={buttonVariants({size:'icon',variant:'ghost'})} title="More actions" aria-label={'More actions for '+name}><Ellipsis aria-hidden="true"/></DropdownMenuTrigger>
      <DropdownMenuContent>
        {items.map(({label,busy,Icon,action})=><DropdownMenuItem key={label} className="menu-item" onClick={()=>run(busy,action)}><Icon size={16} aria-hidden="true"/>{label}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>}
    {can.remove && <RecordRemovalDialog label="Remove" size={list ? 'lg' : 'icon'} triggerVariant="ghost" accessibleLabel={'Remove '+name}
      description={surface==='competitor' ? 'Remove this post from Competitor Watch for everyone in this workspace? Existing evidence links and collection records are kept.'
        : 'Remove this from the active listening views for everyone in the workspace? Existing work and saved reports are kept.'}
      action={remove}/>}
    </div>}
    {error && <p role="alert" className="action-error">{error}</p>}
  </>
}

/** The two choices as facts of the signal's own page. */
export function SignalReview({className,...props}:Parameters<typeof useReview>[0] & {className:string}) {
  const {sentiment,status,error,pending} = useReview(props)
  return <div aria-busy={pending || undefined}>
    <dl className={className}><div><dt>Sentiment</dt><dd>{sentiment}</dd></div><div><dt>Status</dt><dd>{status}</dd></div></dl>
    {error && <p role="alert" className="action-error">{error}</p>}
  </div>
}
