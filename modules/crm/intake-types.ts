import type { Answers } from './journey'
import type { RoutingData } from './routing-types'

export type RowResult = {
  status:'inserted'|'updated'|'skipped'|'disputed'|'invalid'
  reason?:string
  id?:string
  input?:Record<string,unknown>
}
export type IntakeResult = {rows:RowResult[]; secret?:string}
export type ImportBatch = {
  id:string; source:string; account:string; historical:boolean; created_at:string; rows:RowResult[]
  counts:Partial<Record<RowResult['status'],number>>
}
type Prospect = {received?:string; ref?:string; name:string; phone?:string; hidden?:string; interest:string; campaign?:string; note?:string; followup?:string; fields?:Answers}
export type Dispute = {
  id:string; source:string; account:string; historical:boolean; created_at:string; reason:string; input:Prospect
  /** The name of the client it is for. */
  client?:string|null
  candidates:{id:string;name:string;interest:string;phone?:string;hidden?:string;same?:boolean;source:string;owner:string|null;closed:string|null;pending?:boolean;at:string}[]
}
export type IntakeData = RoutingData & {
  batches:ImportBatch[]
  total?:number
  disputes:Dispute[]
  policy:{mode:'interest'|'active'|'separate';days:number;names:boolean}
  sources:{id:string;source:string;account:string;enabled:boolean;form:string;mapping:Record<string,string>}[]
}
