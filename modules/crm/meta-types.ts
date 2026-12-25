export type PageInfo = {
  label?:string|null;instagram?:string|null;igForms?:string[]
  account:string; forms:string[]; revision:string; dataset:string|null
  sent:number; pending:number; failed:number
}
export type Provider='google'|'tiktok'|'whatsapp'
export type ChannelAccount={provider:Provider;account:string;forms:string[];label?:string|null;pageId?:string|null;revision:string}
export type ChannelBinding={wid:string;provider:Provider|'page';account:string;forms:string[];page?:string|null;instagram?:string|null;igForms?:string[]}
export type MetaStatus = {demo:boolean;pages:PageInfo[];accounts?:ChannelAccount[]}
export type StoredPage = {wid:string;account:string;forms:string[];page:string}
export type ConversionJob = {
  id:string; lease:string; wid:string; account:string; dataset:string; secret:string
  ref:string; event:string; time:number
}
