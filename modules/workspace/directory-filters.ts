export type DirectoryQuery = Record<string, string | string[] | undefined>

export function directoryFilters(query:DirectoryQuery, statuses:Record<string,string>={}) {
  return {
    q:typeof query.q==='string' ? query.q.trim().slice(0,100) : '',
    status:typeof query.status==='string' && Object.hasOwn(statuses,query.status) ? query.status : '',
  }
}
