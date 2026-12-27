import type { SearchKind, SearchPage, SearchResult } from './contracts'

const kinds:readonly unknown[]=['feature','task','client','project'] satisfies SearchKind[]
const text=(value:unknown):value is string=>typeof value==='string'
const optional=<T extends string|boolean>(value:unknown,type:'string'|'boolean')=>{
  if (value!==undefined && typeof value!==type) throw new Error('Search answer is not valid')
  return value as T|undefined
}

/** Checks a search answer in the browser. A result may only open a page of this portal. */
export function searchPage(answer:unknown):SearchPage {
  const {results,nextCursor,partial}=(answer ?? {}) as Record<string,unknown>
  if (!Array.isArray(results) || results.length>50) throw new Error('Search answer is not valid')
  return {
    results:results.map((row:unknown):SearchResult=>{
      const {kind,id,title,href,subtitle}=(row ?? {}) as Record<string,unknown>
      if (!kinds.includes(kind) || !text(id) || !text(title) || !text(href) || !/^\/(?![\/\\])[^\\\p{Cc}]*$/u.test(href)) throw new Error('Search answer is not valid')
      return {kind:kind as SearchKind,id,title,href,subtitle:optional<string>(subtitle,'string')}
    }),
    nextCursor:optional<string>(nextCursor,'string'),partial:optional<boolean>(partial,'boolean'),
  }
}
