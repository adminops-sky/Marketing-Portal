import type { GoogleGrantStatus, GoogleMapping } from '../google/contracts.ts'

/** How one integration stands. Only `need` is counted in the menu: something was started, and it cannot go on without a person.
    `off` was never set up, which is a choice. `wait` needs a change on the server. */
export type Standing={tone:'ok'|'need'|'off'|'wait'|'paused';label:string}

const grant:Record<GoogleGrantStatus,string>={connected:'Authorized',disconnected:'Disconnected',permission:'Permission required'}
/** Google refused this client's resource. A failed or delayed sync is not stuck: it runs again by itself. */
export const googleStuck=(mapping:Pick<GoogleMapping,'status'>)=>mapping.status==='permission'

export function googleStanding({ready,enabled,status,mappings}:{ready:boolean;enabled:boolean;status:GoogleGrantStatus;mappings:readonly Pick<GoogleMapping,'status'>[]}):Standing {
  if (!ready) return {tone:'wait',label:mappings.length ? 'Waiting for deployment setup' : grant[status]}
  // Nothing syncs while the reports are switched off, so nothing waits for anyone.
  if (!enabled) return {tone:status==='connected' ? 'ok' : 'off',label:grant[status]}
  if (status==='permission' || (status==='connected' && mappings.some(googleStuck))) return {tone:'need',label:grant.permission}
  if (status==='connected') return {tone:'ok',label:grant.connected}
  // Client resources were saved, and nobody signed in to Google yet.
  return {tone:mappings.length ? 'need' : 'off',label:grant.disconnected}
}

/** Gemini is the answer also when nobody ever chose a provider, so its missing key counts only once posts are collected. The others can only be chosen with a key. */
export function aiStanding({active,keys,collecting}:{active:string|null|undefined;keys:{has:(provider:string)=>boolean};collecting:boolean}):Standing {
  if (!active) return {tone:'off',label:'Unavailable'}
  if (active==='off') return {tone:'off',label:'Keyword rules only'}
  if (keys.has(active)) return {tone:'ok',label:'Key saved'}
  return {tone:collecting || active!=='gemini' ? 'need' : 'off',label:'API key required'}
}

export function collectorStanding(saved:boolean,daily:number):Standing {
  return !saved ? {tone:'off',label:'Setup required'} : daily ? {tone:'ok',label:'Key saved'} : {tone:'paused',label:'Paused'}
}

const lost:Record<string,string>={access:'Reconnect and grant access',confirm:'Confirm profile'}

/** `rows` are the company accounts of one network, null when they did not load. `page` is the older saved Facebook Page. */
export function socialStanding(rows:readonly {status:string}[]|null,page?:string):Standing {
  if (!rows) return {tone:'off',label:'Unavailable'}
  const problem=rows.map(row=>lost[row.status]).find(Boolean) ?? (page==='access' ? 'Reconnect Page' : undefined)
  if (problem) return {tone:'need',label:problem}
  if (rows.length) return {tone:'ok',label:rows.length+(rows.length===1 ? ' account' : ' accounts')}
  return page==='unknown' ? {tone:'off',label:'Unavailable'} : page ? {tone:'ok',label:page} : {tone:'off',label:'Not connected'}
}
