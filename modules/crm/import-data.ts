import type { Field } from './journey'

export type ImportSheet = {sheet:string; data:unknown[][]}
export type Table = {headers:string[]; rows:string[][]}
export type Mapping = Record<string,string>
export type ImportRow = Record<string,unknown>

const fields = {
  ref:'Record ID',recordType:'Record type',name:'Name',phone:'Phone',interest:'Interest',received:'Received at',
  attempt:'First attempt at',connected:'Connected at',qualified:'Qualified at',handoff:'Handoff at',
  closed:'Outcome',closedAt:'Closed at',value:'Deal value',currency:'Currency',owner:'Owner',team:'Team',pipeline:'Pipeline',stage:'Stage',note:'Note',followup:'Follow-up',optOut:'Opt out',
  campaign:'Campaign',ad:'Ad',form:'Form',landingPage:'Landing page',platform:'Platform',platformAccount:'Platform account',submission:'Submission ID',
}
const aliases = {
  id:'ref',externalid:'ref',leadid:'ref',fullname:'name',contactname:'name',mobile:'phone',phonenumber:'phone',
  createdtime:'received',createdat:'received',submittedat:'received',campaignname:'campaign',formname:'form',
  adname:'ad',ownerid:'owner',notes:'note',
}
const normalize = (s:string) => s.toLowerCase().replace(/[\s_-]+/g,'')
const cell = (value:unknown) => value instanceof Date ? value.toISOString() : String(value ?? '').trim()

export async function readImport(file:File):Promise<ImportSheet[]> {
  if (/\.xlsx$/i.test(file.name)) {
    if (file.size > 5_000_000) throw Error('Save workbooks over 5 MB as CSV first.')
    const [{default:read},{unzipSync},buffer] = await Promise.all([
      import('read-excel-file/browser'),import('fflate'),file.arrayBuffer(),
    ])
    // Inspect archive sizes without inflating any entries before passing it to the reader.
    let expanded = 0
    unzipSync(new Uint8Array(buffer),{filter:entry=>{
      expanded += entry.originalSize
      if (expanded > 25_000_000) throw Error('Split this workbook into smaller files.')
      return false
    }})
    const sheets = await read(buffer,{parseNumber:value => value,worker:false})
    if (!sheets.length) throw Error('This workbook has no sheets.')
    return sheets
  }
  if (!/\.csv$/i.test(file.name)) throw Error('Choose a CSV or XLSX file.')
  if (file.size > 100_000_000) throw Error('Choose a CSV file up to 100 MB.')
  const {default:csv} = await import('papaparse')
  const parsed = csv.parse<string[]>(await file.text(),{skipEmptyLines:'greedy'})
  if (parsed.errors.length) throw Error('Check the CSV delimiter and quotation marks.')
  return [{sheet:file.name,data:parsed.data}]
}

export const batchSize = 100

export function tableFor(data:unknown[][], limit=200_000):Table {
  const [headers,...rows] = data.map(row=>Array.from(row,cell)).filter(row=>row.some(Boolean))
  if (!headers || !rows.length) throw Error('Select a sheet with column headings and records.')
  if (rows.length > limit) throw Error('Choose a selection of up to '+limit.toLocaleString('en-GB')+' rows.')
  if (headers.length > 100 || headers.some(h=>!h || h.length > 150) || new Set(headers).size !== headers.length)
    throw Error('Use up to 100 distinct column headings of 1–150 characters each.')
  if (rows.some(row => row.length !== headers.length)) throw Error('Check for rows with missing or extra columns.')
  return {headers,rows}
}

export function objectSheet(records:ImportRow[]):ImportSheet {
  const headers = [...new Set(records.flatMap(row=>Object.keys(row)))]
  return {sheet:'Records',data:[headers,...records.map(row=>headers.map(h=>Object.hasOwn(row,h) ? row[h] : ''))]}
}

export function targets(custom:Field[]):Mapping {
  return {...fields,...Object.fromEntries(custom.filter(f=>!f.archived && !f.readonly)
    .map(f=>['field:'+f.id,f.label+' ('+f.target+')']))}
}
export function matchColumns(headers:string[], custom:Field[], saved?:Mapping):Mapping {
  const options = targets(custom)
  const names = new Map(Object.entries(aliases))
  for (const [key,label] of Object.entries(options)) {
    names.set(normalize(key),key)
    names.set(normalize(label),key)
  }
  for (const field of custom) {
    const label = normalize(field.label)
    if (!names.has(label) && custom.filter(f=>normalize(f.label)===label).length===1) names.set(label,'field:'+field.id)
  }
  return Object.fromEntries(headers.map(header=>{
    const key = saved && Object.hasOwn(saved,header) ? saved[header] : names.get(normalize(header))
    return [header,key && Object.hasOwn(options,key) ? key : '']
  }))
}

function booleanCell(value:string) {
  if (/^(yes|true|1)$/i.test(value)) return 'true'
  if (/^(no|false|0)$/i.test(value)) return 'false'
  return value
}

// Leave invalid values intact for row-level server validation and correction.
function answer(field:Field, value:string) {
  if (field.type === 'number' && /^[-+]?(\d+\.?\d*|\.\d+)$/.test(value) && Number.isFinite(+value)) return +value
  if (field.type === 'checkbox') {
    const parsed = booleanCell(value)
    return parsed==='true' ? true : parsed==='false' ? false : value
  }
  if (field.type === 'date') return value.replace(/T00:00:00\.000Z$/,'')
  if (field.type === 'multi') return value.split('|').map(v=>v.trim())
  return value
}

// Batch IDs repeat for the same run and position, so a retried batch returns its first result.
export function batchId(run:string,index:number) {
  return run.slice(0,24)+String(index).padStart(12,'0')
}

export function mapRows(table:Table, mapping:Mapping, overrides:Mapping, custom:Field[]) {
  const keys = table.headers.map(h=>mapping[h])
  const selected = keys.filter(Boolean)
  if (!selected.length) throw Error('Map at least one column.')
  if (selected.length !== new Set(selected).size) throw Error('Map each CRM field only once.')
  return table.rows.map(values=>{
    const row:ImportRow = {}, fields:ImportRow = {}
    keys.forEach((key,i)=>{
      const value = values[i].trim()
      if (!value || !key) return
      const field = custom.find(f=>'field:'+f.id === key)
      if (field) fields[field.id] = answer(field,value)
      else if (key==='optOut') row[key] = booleanCell(value)
      else if (key==='recordType') row[key] = value.toLowerCase()
      else if (Object.hasOwn(overrides,key+':'+value)) row[key] = overrides[key+':'+value]
      // Meta writes l: and p: before the numbers in its own lead file.
      else row[key] = key==='ref' ? value.replace(/^l:(?=\d)/,'') : key==='phone' ? value.replace(/^p:(?=\+?\d)/,'') : value
    })
    if (Object.keys(fields).length) row.fields = fields
    return row
  })
}
