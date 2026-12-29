/** One Facebook page with active ads. This is all that leaves the server, and nothing of it is stored. */
export type Business = { page: string; name: string; kind: string; likes: number | null; ads: number; since: string | null; text: string }

export const searchCountries = { EG:'Egypt', SA:'Saudi Arabia', AE:'United Arab Emirates' } as const
export type SearchCountry = keyof typeof searchCountries

/** How many market words the setup of one person keeps. */
export const wordLimit = 20
/** `words` in their order without repeats, whatever way the letters were typed, and never more than the limit. */
export function joinWords(...words: string[]) {
  const seen = new Set<string>()
  return words.filter(word => !seen.has(word.toLowerCase()) && seen.add(word.toLowerCase())).slice(0,wordLimit)
}

// The provider does not mark a person's own profile, so the kind of page has to tell.
const persons = new Set(['actor','artist','athlete','author','blogger','comedian','dancer','digital creator','entrepreneur','fashion model',
  'gamer','gaming video creator','government official','journalist','motivational speaker','musician','musician/band','news personality','personal blog',
  'political candidate','politician','public figure','reel creator','scientist','sportsperson','video creator','writer'])

const object = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
const line = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g,' ').trim() : ''
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []

function firstWords(shown: Record<string, unknown>) {
  // An ad with several versions keeps its texts in the cards. A text in double braces is a gap that Facebook fills in later.
  const text = [shown.body,...list(shown.cards).map(card=>object(card).body)].map(body=>line(body) || line(object(body).text)).find(text=>text && !text.includes('{{')) ?? ''
  return text.length > 100 ? text.slice(0,100).replace(/\s\S*$/,'') + '…' : text
}

function readAd(raw: unknown): Business[] {
  const ad = object(raw), shown = object(ad.snapshot)
  // A number too large for JavaScript has lost its last digits, so it would name another page.
  const page = typeof ad.page_id === 'string' ? ad.page_id : String(count(ad.page_id))
  const name = line(ad.page_name) || line(shown.page_name), kinds = list(shown.page_categories).map(line)
  if (!/^[0-9]{5,32}$/.test(page) || !name || shown.page_is_deleted === true || kinds.some(kind=>persons.has(kind.toLowerCase()))) return []
  const start = count(ad.start_date)
  return [{ page, name:name.slice(0,150).toWellFormed(), kind:kinds.find(Boolean) ?? '', likes:count(shown.page_like_count), ads:1,
    since:start && start < 1e11 ? new Date(start*1000).toISOString() : null, text:firstWords(shown) }]
}

/** Each page once, in the order it was first found. */
export function mergeBusinesses(before: Business[], more: Business[]) {
  const pages = new Map(before.map(item=>[item.page,item]))
  for (const item of more) {
    const old = pages.get(item.page)
    pages.set(item.page,old ? { ...old, ads:old.ads+item.ads, text:old.text || item.text,
      since:[old.since,item.since].filter(day=>day!==null).sort()[0] ?? null } : item)
  }
  return [...pages.values()]
}

/** `credits` is null when nobody knows the price. The database counts that as one. */
export type BusinessSearch = { state: 'complete'; credits: number | null; businesses: Business[]; cursor: string | null }
  | { state: 'restricted' | 'credits_exhausted' | 'paused' | 'failed'; credits: number | null }

const refusals: Record<number, 'restricted' | 'credits_exhausted' | 'paused'> = { 401:'restricted', 403:'restricted', 402:'credits_exhausted', 429:'paused' }

/** Asks ScrapeCreators once for active ads. It never repeats a request, because each one can cost a credit. */
export async function searchBusinesses({ word, country, cursor }: { word: string; country: SearchCountry; cursor: string | null },
  key: string, request: typeof fetch = fetch): Promise<BusinessSearch> {
  const url = new URL('https://api.scrapecreators.com/v1/facebook/adLibrary/search/ads')
  for (const [name,value] of Object.entries({ query:word, country, status:'ACTIVE', ...(cursor && { cursor }) })) url.searchParams.set(name,value)
  const response = await request(url,{ headers:{ 'x-api-key':key }, signal:AbortSignal.timeout(40_000), redirect:'error' }).catch(()=>null)
  if (!response) return { state:'failed', credits:null }
  const answer = object(await response.json().catch(()=>null)), credits = count(answer.credits_charged)
  const refused = refusals[response.status] ?? refusals[Number(answer.errorStatus)]
  if (refused) return { state:refused, credits:credits ?? 0 }
  if (!response.ok || answer.success === false || answer.error || !Array.isArray(answer.searchResults)) return { state:'failed', credits }
  const next = typeof answer.cursor === 'string' ? answer.cursor : ''
  return { state:'complete', credits, businesses:mergeBusinesses([],answer.searchResults.flatMap(readAd)),
    // shortcut: a cursor grows with each page and must fit in an address, so a search ends near 1,500 ads. Send it by POST when that is too few.
    cursor:next && next !== cursor && next.length <= 8000 && answer.searchResults.length ? next : null }
}
