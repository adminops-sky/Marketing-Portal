'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { batchId, batchSize, type ImportRow, type Table } from './import-data'
import { intakeAction } from './intake-actions'
import type { RowResult } from './intake-types'
import { downloadCsv, toCsv } from './report-data'
import s from './config-editor.module.css'
import desk from './sales.module.css'

const labels = {inserted:'Inserted',updated:'Updated',skipped:'Already imported',disputed:'Needs review',invalid:'Invalid'} as const
const number = new Intl.NumberFormat('en-GB')

// Batches run one at a time so repeat contacts inside the file are still recognized.
export function ImportRun({wid,source,account,table,rows,close}:{
  wid:string;source:string;account:string;table:Table;close:()=>void;rows:(from:number,to:number)=>ImportRow[]
}) {
  const [run] = useState(()=>crypto.randomUUID())
  const [state,setState] = useState<'running'|'paused'|'done'>('running')
  const [error,setError] = useState('')
  const [progress,setProgress] = useState({next:0,counts:{} as Partial<Record<RowResult['status'],number>>,invalid:[] as {row:number;reason:string}[]})
  const latest = useRef(progress)
  const total = table.rows.length

  useEffect(()=>{
    if (state!=='running') return
    let stopped = false
    const warn = (event:BeforeUnloadEvent)=>event.preventDefault()
    addEventListener('beforeunload',warn)
    async function work() {
      while (!stopped && latest.current.next<total) {
        const {next,counts,invalid} = latest.current
        const response = await intakeAction(wid,{kind:'import',source,account,historical:true,run,
          batch:batchId(run,next/batchSize),rows:rows(next,next+batchSize),more:next+batchSize<total})
        if (!response.result) throw Error(response.error)
        const tally = {...counts}, problems = [...invalid]
        response.result.rows.forEach(({status,reason},i)=>{
          tally[status] = (tally[status] ?? 0)+1
          if (status==='invalid') problems.push({row:next+i,reason:reason ?? ''})
        })
        latest.current = {next:Math.min(next+batchSize,total),counts:tally,invalid:problems}
        setProgress(latest.current)
      }
      if (!stopped) setState('done')
    }
    // A batch that finished on the server but not here returns the same result when resumed.
    work().catch(reason=>{
      if (stopped) return
      setError(reason instanceof Error && !(reason instanceof TypeError) && reason.message ? reason.message : 'Connection interrupted.')
      setState('paused')
    })
    return ()=>{stopped=true;removeEventListener('beforeunload',warn)}
  // The file and mapping cannot change while this component is open.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[state])

  return <section className={s.editor}><div className={s.stack}>
    <div className={s.row}><h3>{state==='done' ? 'Import finished' : state==='paused' ? 'Import paused' : 'Importing records'}</h3>
      {state==='running' ? <Button variant="outline" onClick={()=>setState('paused')}>Pause</Button> :
        <Button variant="outline" onClick={close}>{state==='done' ? 'Done' : 'Stop here'}</Button>}
    </div>
    <p>{source} · {account} · Historical</p>
    <Progress max={total} value={progress.next} aria-label="Import progress"/>
    <p role="status">{number.format(progress.next)} of {number.format(total)} records checked{state==='running' && ' · Keep this page open'}</p>
    <dl className={desk.tiles}>{Object.entries(labels).map(([status,label])=>
      <div key={status} className="panel p-3"><dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="text-xl font-semibold tabular-nums">{number.format(progress.counts[status as RowResult['status']] ?? 0)}</dd></div>)}</dl>
    {error && state==='paused' && <strong role="alert">{error}</strong>}
    {state==='paused' && <div className={s.row}>
      <p>Records already imported are kept. If you leave, import the same file with the same source and account to continue.</p>
      <Button onClick={()=>{setError('');setState('running')}}>Resume import</Button>
    </div>}
    <div className={desk.actions}>
      {progress.invalid.length>0 && <Button variant="outline" onClick={()=>downloadCsv('rows-to-correct.csv',toCsv([
        [...table.headers,'Problem'],...progress.invalid.map(({row,reason})=>[...table.rows[row],reason])]))}>
        Download {number.format(progress.invalid.length)} rows to correct</Button>}
      {!!progress.counts.disputed && <Link className="quiet-link" href={'/w/'+wid+'/crm/needs-review?by=repeats'}>Review repeat contacts</Link>}
    </div>
  </div></section>
}
