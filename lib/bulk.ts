import { z } from 'zod'

/** One selected record. `version` holds what the change needs to notice that the record is no longer what the person saw. */
export type BulkRow={id:string;name:string;version?:string}
export type BulkResult={failed:string[];error?:string;unconfirmed?:boolean}

/** An error without a code comes from the connection, not the database, so the change may have been saved. */
export const notConfirmed={unconfirmed:true,error:'The connection was lost, so some may have been saved. Refresh the list to check, then try again.'}

const selection=z.array(z.object({
  id:z.union([z.uuid(),z.string().regex(/^[1-9]\d{0,15}$/)]),name:z.string().max(400),version:z.string().max(400).optional(),
})).min(1).max(100)

const once=(rows:BulkRow[])=>[...new Map(selection.parse(rows).map(row=>[row.id,row])).values()]

type Refused={code:string;message:string}

/** Changes one page of records in one request. The database checks each record by itself and returns the refused ones with their place.
    Without an answer nothing is known. With an error nothing was saved. */
export async function inOneRequest(rows:BulkRow[],change:(rows:BulkRow[])=>PromiseLike<{data:(Refused & {n:number})[]|null;error:Refused|null}>,
  why:(refused:Refused)=>string):Promise<BulkResult> {
  const picked=once(rows)
  const {data,error}=await change(picked)
  if (error || !data) return {failed:picked.map(({id})=>id),...(error?.code ? {error:why(error)} : notConfirmed)}
  return {failed:data.map(({n})=>picked[n].id),error:data[0] && why(data[0])}
}

/** Changes one page of records at most, each with its own check, so one refusal does not stop the rest. `change` returns the
    database error, and `why` says what its code means. After the limit of changes a minute, or a lost connection, the rest is left alone. */
export async function eachRecord(rows:BulkRow[],change:(row:BulkRow)=>Promise<{code?:string}|null|undefined>,why:Record<string,string>={}):Promise<BulkResult> {
  const picked=once(rows)
  const failed:string[]=[]
  let error:string|undefined
  for (const [index,row] of picked.entries()) {
    const refused=await change(row)
    if (!refused) continue
    const {code}=refused
    const rest=[...failed,...picked.slice(index).map(({id})=>id)]
    if (!code) return {failed:rest,...notConfirmed}
    if (code==='PT429') return {failed:rest,
      error:'Only 60 changes a minute are allowed. Wait a minute, then continue with the ones still selected.'}
    failed.push(row.id)
    error ??= why[code] ?? (code==='42501' ? 'You do not have access to change this.'
      : code==='P0002' ? 'It was already removed. Refresh the list.' : 'Refresh the list and try again.')
  }
  return {failed,error}
}
