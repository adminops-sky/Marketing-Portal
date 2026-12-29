'use client'

import { DatePickerField } from '@/components/ui/date-picker'
import { saved as confirmSaved, useActionError } from './feedback'
import { CrmSummary } from './disclosure'
import { useMemo, useState, useTransition } from 'react'
import Link from 'next/link'
import { Database, FileSpreadsheet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { intakeAction } from './intake-actions'
import type { ImportBatch, IntakeData, RowResult } from './intake-types'
import type { Config } from './journey'
import { importConnection } from './import-connections'
import type { ImportFilters } from './import-api'
import { ImportRun } from './import-run'
import { batchSize, mapRows, matchColumns, objectSheet, readImport, tableFor, targets,
  type ImportRow, type ImportSheet, type Mapping, type Table } from './import-data'
import { dayText } from '@/lib/portal-time'
import s from './config-editor.module.css'
import desk from './sales.module.css'

type Props = {wid:string; page:'crmImports'|'crmBatches'; data:IntakeData; config:Config}
type Origin = Pick<ImportBatch,'source'|'account'|'historical'>
type Draft = Origin & {table:Table; mapping:Mapping; retry?:string}
type Review = {batch:string; rows:ImportRow[]; results:RowResult[]; saved:boolean}

function Source({wid, open, last}:{wid:string; open:(draft:Draft)=>void; last?:ImportBatch}) {
  const [pending,start] = useTransition()
  const [api,setApi] = useState(false)
  const [error,setError] = useActionError()
  const [sheets,setSheets] = useState<ImportSheet[]>([])
  const [accounts,setAccounts] = useState<Pick<Origin,'source'|'account'>[]>([])
  function run(task:()=>Promise<void>) {
    setError('')
    start(async()=>{
      try { await task() }
      catch (e) { setError(e instanceof Error && !(e instanceof TypeError) ? e.message : 'Could not load the source. Try again.') }
    })
  }
  function switchMode(enabled:boolean) {
    setApi(enabled)
    setSheets([])
    setError('')
    if (enabled) run(async()=>{
      const response = await importConnection(wid)
      if (response.accounts) setAccounts(response.accounts)
      else setError(response.error ?? 'No connections available.')
    })
  }
  return <form className={s.editor} onSubmit={event=>{
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const get = (key:string)=>String(form.get(key) ?? '').trim()
    run(async()=>{
      const origin = api ? accounts[Number(get('connection'))] : {source:get('source'),account:get('account')}
      if (!origin?.account || !origin.source) throw Error('Enter both a source and an account.')
      let sheet = sheets[Number(get('sheet'))]
      if (api) {
        const response = await importConnection(wid,{...origin,recordType:get('recordType') as ImportFilters['recordType'],
          from:get('from'),to:get('to'),form:get('form')})
        if (!response.rows) throw Error(response.error)
        sheet = objectSheet(response.rows)
      }
      if (!sheet) throw Error('Choose a CSV or Excel file.')
      const historical = get('mode')==='historical'
      const table = tableFor(sheet.data,api ? batchSize : undefined)
      if (!historical && table.rows.length>batchSize) throw Error('Import new inquiries in files of up to '+batchSize+' rows. Use Historical for larger files.')
      open({...origin,historical,table,mapping:{}})
    })
  }}>
    <fieldset disabled={pending} className={s.stack}>
      <ToggleGroup className="segmented interior justify-self-start" aria-label="Import from" value={[api ? 'api' : 'file']}
        onValueChange={([next=api ? 'api' : 'file'])=>switchMode(next==='api')}>
        <ToggleGroupItem value="file"><FileSpreadsheet size={15} className="me-1.5" aria-hidden/>File upload</ToggleGroupItem>
        <ToggleGroupItem value="api"><Database size={15} className="me-1.5" aria-hidden/>Read-only API</ToggleGroupItem>
      </ToggleGroup>
      {api ? <>
        <div className={s.grid}>
          <FormSelect label="Source account" name="connection" required options={accounts.map((a,i)=>({value:String(i),label:a.source,detail:a.account}))}/>
          <FormSelect label="Record type" name="recordType" options={[{value:'all',label:'Customers and leads'},{value:'lead',label:'Leads'},{value:'customer',label:'Customers'}]}/>
        </div>
        <details className={s.disclosure}>
          <CrmSummary>Filter by date or form</CrmSummary>
          <div className={s.grid}>
            <DatePickerField label="From" name="from"/>
            <DatePickerField label="Through" name="to"/>
            <label>Form<Input name="form" placeholder="All forms" /></label>
          </div>
        </details>
        <p>The simulated account contains two examples from March 2026. Confirming saves them to this workspace.</p>
      </> : <>
        <div className={s.grid}>
          <label>Source system<Input name="source" required maxLength={80} placeholder="Original CRM or platform" /></label>
          <label>Source account<Input name="account" required maxLength={80} placeholder="Account ID or name" /></label>
        </div>
        <label>CSV or Excel workbook<Input type="file" accept=".csv,.xlsx" required onChange={event=>{
          const file = event.target.files?.[0]
          setSheets([])
          if (file) run(async()=>setSheets(await readImport(file)))
        }} /></label>
        {sheets.length>1 && <FormSelect label="Worksheet" name="sheet" options={sheets.map(({sheet},i)=>({value:String(i),label:sheet}))}/>}
        <p>Use the same source and account across files and API imports to recognize repeat records. Exclude inventory and private chats.</p>
      </>}
      <div className={s.mode}>
      <FormSelect label="Import mode" name="mode" aria-describedby="intake-mode-help"
        options={[{value:'historical',label:'Historical, reminders off'},{value:'live',label:'New, route on import'}]}/>
      <p id="intake-mode-help">Only new inquiries start routing and response timers. Historical follow-ups need your approval.</p>
      </div>
      <div className={s.footer}>
        <p>{api ? 'Up to 100 records' : 'Historical CSV up to 200,000 rows · Excel up to 5 MB · New inquiries up to 100 rows'}</p>
        <Button type="submit" disabled={pending || (api ? !accounts.length : !sheets.length)}>{pending?'Reading…':api?'Fetch records':'Map columns'}</Button>
      </div>
      {error && <strong role="alert">{error}</strong>}
      {last && <p>Last completed batch · {last.source} / {last.account} · {recordCount(last)} records · {dayText(last.created_at,'Africa/Cairo')}</p>}
      <Link className="underline underline-offset-4" href={'/w/'+wid+'/crm/batches'}>Review completed batches</Link>
    </fieldset>
  </form>
}

const recordCount=(batch:ImportBatch)=>Object.values(batch.counts).reduce((sum,n)=>sum+n,0)

function Report({wid,rows,counts,historical,retry}:{wid:string; rows:RowResult[]; counts?:ImportBatch['counts']; historical:boolean; retry?:(input:ImportRow)=>void}) {
  const [filter,setFilter] = useState('all')
  const [activated,setActivated] = useState<string[]>([])
  const [pending,start] = useTransition()
  const [error,setError] = useActionError()
  function activate(id:string) {
    start(async()=>{
      try {
        const response = await intakeAction(wid,{kind:'activate',id})
        setError(response.error ?? '')
        if (!response.error) {
          setActivated(ids=>[...ids,id])
          confirmSaved('Reminder activated.')
        }
      } catch { setError('Could not verify the reminder. Refresh to check its status.') }
    })
  }
  return <div className={s.stack}>
    <div className={desk.filters}>
      {['all','inserted','updated','skipped','disputed','invalid'].map(status=>
        <button key={status} aria-pressed={status===filter} onClick={()=>setFilter(status)}>
          <strong>{counts ? status==='all' ? Object.values(counts).reduce((sum,n)=>sum+n,0) : counts[status as RowResult['status']] ?? 0
            : rows.filter(r=>status==='all'||status===r.status).length}</strong>
          {status==='disputed'?'Needs review':status[0].toUpperCase()+status.slice(1)}
        </button>)}
    </div>
    {error && <p role="alert">{error}</p>}
    {counts && <p>Showing up to 200 records that need attention. Imported records are in Leads.</p>}
    <div className="max-h-96 overflow-auto">
      {rows.map(({status,reason,input,id},i)=> (filter==='all'||filter===status) &&
        <div className={s.item} key={i}>
          <div className={s.row}>
            <span>#{i+1} · {String(input?.name || input?.ref || id || 'Record')} · <b>{status}</b> {reason}</span>
            {retry && status==='invalid' && input && <Button variant="outline" onClick={()=>retry(input)}>Correct and retry</Button>}
            {retry && historical && (status==='inserted'||status==='updated') && input?.followup != null && id &&
              (input.activated || activated.includes(id) ? <span>Reminder active</span> :
                <Button disabled={pending} variant="outline" onClick={()=>activate(id)}>Activate reminder · {String(input.followup)}</Button>)}
          </div>
          {input && <details><CrmSummary>Mapped details</CrmSummary>
            {Object.entries(input).map(([key,value])=><p key={key}><b>{key}</b> · {typeof value==='object'?JSON.stringify(value):String(value)}</p>)}
          </details>}
        </div>)}
    </div>
  </div>
}

function Coverage({rows}:{rows:ImportRow[]}) {
  const dates=rows.map(row=>Date.parse(String(row.received??''))).filter(Number.isFinite)
  const range=dates.length ? [Math.min(...dates),Math.max(...dates)].map(d=>new Date(d).toISOString().slice(0,10)).join(' to ') : 'No usable dates'
  return <div className={s.item}>
    <strong>Coverage in this batch</strong>
    <p>{range} (UTC) · {rows.length-dates.length} without a usable date</p>
    <p>{['form','campaign','ad','submission'].map(key=>key+' '+rows.filter(r=>r[key]).length+'/'+rows.length).join(' · ')}</p>
    <p>The source may have additional records outside this selection.</p>
  </div>
}

function mappingKey(wid:string,origin:Origin) {
  return JSON.stringify(['crm-mapping',wid,origin.source,origin.account])
}

function Editor({wid,config,data,draft,close,retry}:Omit<Props,'page'> & {draft:Draft;close:()=>void;retry:(row:ImportRow)=>void}) {
  const [table,setTable] = useState(draft.table)
  const [mapping,setMapping] = useState(draft.mapping)
  const [overrides,setOverrides] = useState<Mapping>({})
  const [review,setReview] = useState<Review>()
  const [pending,start] = useTransition()
  const [error,setError] = useActionError()
  const [saved,setSaved] = useState(false)
  const [running,setRunning] = useState(false)
  const bulk = table.rows.length>batchSize
  const columns = useMemo(()=>table.headers.map((_,i)=>{
    const filled = table.rows.flatMap(row=>row[i] ? [row[i]] : [])
    return {sample:filled.slice(0,2).join(' · ').slice(0,125),blank:table.rows.length-filled.length}
  }),[table])
  const options = targets(config.fields)
  const [search,setSearch] = useState('')
  const query=search.trim().toLowerCase()
  const headers=table.headers.map((header,i)=>({header,i})).filter(({header})=>
    !query || header.toLowerCase().includes(query) || options[mapping[header]]?.toLowerCase().includes(query))
  const mapped=table.headers.filter(header=>mapping[header]).length
  const {source,account,historical} = draft
  const choices = {
    owner:data.staff.filter(person=>person.agent || person.manual).map(p=>({id:p.id,name:p.name+' · '+p.teams.join(', ')})),
    pipeline:config.pipelines,
    stage:config.pipelines.flatMap(p=>p.stages.map(stage=>({id:stage.id,name:stage.name+' · '+p.name}))),
  }
  // Match pipeline and stage names from the file, such as "Fresh Lead", before asking anyone to choose.
  const resolved = useMemo(()=>{
    const named = [...config.pipelines.map(p=>({key:'pipeline:',id:p.id,name:p.name})),
      ...config.pipelines[0].stages.map(stage=>({key:'stage:',id:stage.id,name:stage.name}))]
    const found = table.headers.flatMap((header,i)=>named.filter(item=>item.key===mapping[header]+':').flatMap(item=>
      [...new Set(table.rows.map(row=>row[i].trim()))].filter(value=>value.toLowerCase()===item.name.toLowerCase())
        .map(value=>[item.key+value,item.id])))
    return {...Object.fromEntries(found),...overrides} as Mapping
  },[config.pipelines,table,mapping,overrides])
  function submit(confirm:boolean) {
    setError('')
    start(async()=>{
      try {
        const rows = review?.rows ?? mapRows({...table,rows:table.rows.slice(0,batchSize)},mapping,resolved,config.fields)
        if (new Blob([JSON.stringify(rows)]).size > 800_000) throw Error('Split this batch into smaller files before previewing.')
        const batch = review?.batch ?? crypto.randomUUID()
        const response = await intakeAction(wid,{kind:confirm?'import':'preview',source,account,historical,batch,rows})
        if (!response.result || response.error) throw Error(response.error ?? 'Could not check this batch.')
        if (confirm) confirmSaved('Import processed. Review the results below.')
        setReview({batch,rows,saved:confirm,results:response.result.rows.map((result,i)=>({...result,input:{...rows[i],...result.input}}))})
      } catch (e) { setError(e instanceof Error && !(e instanceof TypeError) ? e.message : 'Connection interrupted. Retry this batch.') }
    })
  }
  if (running) return <ImportRun {...{wid,source,account,table}} close={close}
    rows={(from,to)=>mapRows({...table,rows:table.rows.slice(from,to)},mapping,resolved,config.fields)}/>
  return <section className={s.editor}>
    <fieldset className={s.stack} disabled={pending}>
      <div className={s.row}>
        <h3>{review ? review.saved ? 'Batch report' : 'Import preview' : draft.retry ? 'Correct record' : 'Map columns'}</h3>
        <Button variant="outline" onClick={close}>{review?.saved?'Done':'Cancel'}</Button>
      </div>
      <p>{source} · {account} · {historical?'Historical':'New inquiries'} · {table.rows.length.toLocaleString('en-GB')} records</p>
      {review ? <>
        <p>{review.saved?'Batch saved.':'Check notes, dates and follow-ups before confirming. Invalid records will stay in the report for correction.'}
          {historical && ' Historical reminders stay off until activated.'}</p>
        {bulk && <p role="status">This preview checks the first {batchSize} records. The import checks every record and lists the ones it could not add.</p>}
        {!review.saved && <Coverage rows={review.rows}/>}
        <Report key={String(review.saved)} wid={wid} historical={historical} rows={review.results} retry={review.saved?retry:undefined}/>
        {!review.saved && <div className={s.footer}>
          <Button onClick={()=>setReview(undefined)} variant="outline">Edit mapping</Button>
          <Button disabled={pending} onClick={()=>bulk ? setRunning(true) : submit(true)}>{bulk ? 'Import '+table.rows.length.toLocaleString('en-GB')+' records' : 'Confirm import'}</Button>
        </div>}
      </> : <>
        <p>Include a name, phone and lead interest. Records without an ID or submission ID need review.
          Blank cells leave existing values intact. Use ISO dates and separate multiple choices with |.</p>
        <div className={s.row}>
          {draft.retry ? <strong>Update the details that need correction</strong> :
            <strong>{mapped} of {table.headers.length} columns mapped</strong>}
          {table.headers.length>6 && <Input type="search" aria-label="Find import field"
            value={search} placeholder="Find a field or column" onChange={e=>setSearch(e.target.value)}/>}
        </div>
        {!headers.length && <p role="status">No matching fields. Try a different search.</p>}
        <div className={draft.retry?s.grid:s.group}>
          {headers.map(({header,i})=>{
            if (draft.retry) return <label key={header}>{options[mapping[header]] ?? header}
              <Input value={table.rows[0][i]} onChange={e=>setTable({...table,rows:[table.rows[0].map((v,j)=>i===j?e.target.value:v)]})}/>
            </label>
            return <div className={s.item} key={header}>
              <div className={s.grid}>
                <div><b>{header}</b><p>{columns[i].sample || 'No values'} · {columns[i].blank} blank</p></div>
                <FormSelect label={'CRM field for '+header} value={mapping[header]} onValueChange={next=>{
                  setMapping({...mapping,[header]:next})
                  setSaved(false)
                }} options={[{value:'',label:'Skip column'},...Object.entries(options).map(([value,label])=>({value,label}))]}/>
              </div>
            </div>
          })}
        </div>
        {Object.entries(choices).map(([key,items])=>{
          const i = table.headers.findIndex(h=>mapping[h]===key)
          if (i<0) return null
          const values = [...new Set(table.rows.map(row=>row[i].trim()).filter(Boolean))]
          return values.length>0 && <div className={s.grid} key={key}>
            {values.map(value=><FormSelect key={value} label={options[key]+' · '+value} value={resolved[key+':'+value] ?? ''}
              onValueChange={next=>setOverrides({...overrides,[key+':'+value]:next || value})}
              options={[{value:'',label:'Use source ID'},...items.map(({id,name})=>({value:id,label:name}))]}/>)}
          </div>
        })}
        <div className={s.footer}>
          {!draft.retry && <Button variant="outline" onClick={()=>{
            try {
              localStorage.setItem(mappingKey(wid,draft),JSON.stringify(mapping))
              setSaved(true)
              confirmSaved('Column mapping saved on this device.')
            } catch {setError('This browser could not save the mapping.')}
          }}>{saved?'Column mapping saved':'Save column mapping on this device'}</Button>}
          <Button onClick={()=>submit(false)} disabled={pending}>Preview import</Button>
        </div>
      </>}
      {pending && <p role="status">Checking records…</p>}
      {error && <strong role="alert">{error}</strong>}
    </fieldset>
  </section>
}

export function Imports(props:Props) {
  const {wid,page,data,config} = props
  const [draft,setDraft] = useState<Draft>()
  function open(next:Draft) {
    let saved:Mapping|undefined
    try {saved = JSON.parse(localStorage.getItem(mappingKey(wid,next)) ?? 'null')} catch { /* Optional device preference. */ }
    setDraft({...next,mapping:matchColumns(next.table.headers,config.fields,saved)})
  }
  function correct(origin:Origin,input:ImportRow) {
    const headers = Object.keys(targets(config.fields))
    const values = headers.map(key=>{
      const value = key.startsWith('field:') ? (input.fields as ImportRow)?.[key.slice(6)] : input[key]
      return Array.isArray(value) ? value.join('|') : String(value ?? '')
    })
    setDraft({...origin,retry:crypto.randomUUID(),table:{headers,rows:[values]},mapping:Object.fromEntries(headers.map(key=>[key,key]))})
  }
  if (draft) return <Editor key={String(draft.retry)} {...props} draft={draft} close={()=>setDraft(undefined)} retry={input=>correct(draft,input)}/>
  if (page==='crmImports') return <Source wid={wid} open={open} last={data.batches[0]}/>
  return <div className={desk.desk}>
    {!data.batches.length && <div className={s.editor}>No import batches yet.</div>}
    {data.batches.map(batch=><details key={batch.id} className={s.editor}>
      <CrmSummary>{batch.source} · {batch.account} · {batch.historical?'Historical':'New inquiries'} · {recordCount(batch).toLocaleString('en-GB')} records
        <small>{dayText(batch.created_at,'Africa/Cairo',{time:true})} · {batch.counts.invalid ?? 0} invalid</small></CrmSummary>
      <Report wid={wid} rows={batch.rows} counts={recordCount(batch)>batch.rows.length ? batch.counts : undefined} historical={batch.historical} retry={input=>correct(batch,input)}/>
    </details>)}
  </div>
}
