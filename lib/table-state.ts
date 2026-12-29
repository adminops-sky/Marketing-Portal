import { defaultPageSize, pageNumber, pageSize } from './page-size.ts'

/** Page, size, sort and filters of a list, read from the address. `sorts` names what the server may sort by, and a
    leading "-" means descending. `keep` holds choices that are not filters, so clearing the filters leaves them. A page with
    more than one list gives the smaller one a `prefix`: "task" reads taskPage, taskSize and taskSort. */
export function tableState(path:string,query:Record<string,unknown>,
  {sorts=[],sort:usual='',filters={},keep={},prefix='',hash=''}:{sorts?:readonly string[];sort?:string;filters?:Record<string,string>
    keep?:Record<string,string>;prefix?:string;hash?:string}={}) {
  const name=(key:string)=>prefix ? prefix+key[0].toUpperCase()+key.slice(1) : key
  const size=pageSize(query[name('size')])
  const asked=query[name('sort')]
  const sort=typeof asked==='string' && sorts.includes(asked.replace(/^-/,'')) ? asked : usual
  const kept:Record<string,string>={...keep,...(size===defaultPageSize ? {} : {[name('size')]:String(size)}),...(sort===usual ? {} : {[name('sort')]:sort})}
  const params={...Object.fromEntries(Object.entries(filters).filter(([,value])=>value)),...kept}
  const address=(values:Record<string,string>)=>(Object.keys(values).length ? path+'?'+new URLSearchParams(values) : path)+hash
  return {
    path,size,sort,usual,kept,params,page:pageNumber(query[name('page')]),
    // Every change starts again at page 1, except a change of page.
    href:(change:{page?:string;size?:string;sort?:string})=>
      address({...params,...Object.fromEntries(Object.entries(change).map(([key,value])=>[name(key),value]))}),
    clear:Object.values(filters).some(Boolean) ? address(kept) : undefined,
  }
}
export type TableState=ReturnType<typeof tableState>

/** A heading goes up, down, then back to the usual order of the list. One that is written with "-" starts with down. */
export function nextSort({sort,usual}:Pick<TableState,'sort'|'usual'>,column:string) {
  const turned=column.startsWith('-') ? column.slice(1) : '-'+column
  return sort===column ? turned : sort===turned && sort!==usual ? usual : column
}

/** The same order for a list the server already holds in full. Empty values come last in both directions. */
export function sortRows<Row>(rows:Row[],sort:string,value:(row:Row,key:string)=>string|number|null|undefined) {
  const key=sort.replace(/^-/,''), turn=sort.startsWith('-') ? -1 : 1
  return rows.toSorted((first,second)=>{
    const a=value(first,key), b=value(second,key)
    if (a==null || b==null || a==='' || b==='') return Number(a==null || a==='')-Number(b==null || b==='')
    return turn*(typeof a==='number' && typeof b==='number' ? a-b : String(a).localeCompare(String(b),'en',{numeric:true}))
  })
}
