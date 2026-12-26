import { z } from 'zod'

/** One selected record. `version` holds what the change needs to notice that the record is no longer what the person saw. */
export type BulkRow={id:string;name:string;version?:string}
export type BulkResult={failed:string[];error?:string}

const selection=z.array(z.object({
  id:z.union([z.uuid(),z.string().regex(/^[1-9]\d{0,15}$/)]),name:z.string().max(400),version:z.string().max(400).optional(),
})).min(1).max(100)

/** Changes one page of records at most, each with its own check, so one refusal does not stop the rest. `change` returns a
    database error code, and `why` says what the code means. After the limit of changes a minute the rest is left alone. */
export async function eachRecord(rows:BulkRow[],change:(row:BulkRow)=>Promise<string|undefined>,why:Record<string,string>={}):Promise<BulkResult> {
  const picked=[...new Map(selection.parse(rows).map(row=>[row.id,row])).values()]
  const failed:string[]=[]
  let error:string|undefined
  for (const [index,row] of picked.entries()) {
    const code=await change(row)
    if (code==='PT429') return {failed:[...failed,...picked.slice(index).map(({id})=>id)],
      error:'Only 60 changes a minute are allowed. Wait a minute, then continue with the ones still selected.'}
    if (!code) continue
    failed.push(row.id)
    error ??= why[code] ?? (code==='42501' ? 'You do not have access to change this.'
      : code==='P0002' ? 'It was already removed. Refresh the list.' : 'Refresh the list and try again.')
  }
  return {failed,error}
}
