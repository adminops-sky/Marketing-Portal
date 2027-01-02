/** One Facebook page with active ads. This is all that leaves the server, and nothing of it is stored.
    `ads` has the numbers of its ads. `word` and `country` are the search that found it first. */
export type Business = { page: string; name: string; kind: string; likes: number | null; ads: string[]; since: string | null; text: string; word: string; country: string }

const countryNames = new Intl.DisplayNames('en',{ type:'region' })
/** Every country where people live by its ISO code, in the order of the names, and ALL for ads that run anywhere. */
export const searchCountries: Record<string,string> = { ALL:'All countries', ...Object.fromEntries((
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ '+
  'DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT '+
  'JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ '+
  'NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ '+
  'TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'
).split(' ').map(code => [code,countryNames.of(code)!]).sort(([,a],[,b]) => a.localeCompare(b,'en'))) }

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

function readAd(raw: unknown, word: string, country: string): Business[] {
  const ad = object(raw), shown = object(ad.snapshot)
  // A number too large for JavaScript has lost its last digits, so it would name another page.
  const page = typeof ad.page_id === 'string' ? ad.page_id : String(count(ad.page_id))
  const name = line(ad.page_name) || line(shown.page_name), kinds = list(shown.page_categories).map(line)
  if (!/^[0-9]{5,32}$/.test(page) || !name || shown.page_is_deleted === true || kinds.some(kind=>persons.has(kind.toLowerCase()))) return []
  const start = count(ad.start_date)
  return [{ page, name:name.slice(0,150).toWellFormed(), kind:kinds.find(Boolean) ?? '', likes:count(shown.page_like_count), ads:[String(ad.ad_archive_id)],
    since:start && start < 1e11 ? new Date(start*1000).toISOString() : null, text:firstWords(shown), word, country }]
}

/** Each page once, in the order it was first found, and each of its ads once. */
export function mergeBusinesses(before: Business[], more: Business[]) {
  const pages = new Map(before.map(item=>[item.page,item]))
  for (const item of more) {
    const old = pages.get(item.page)
    pages.set(item.page,old ? { ...old, ads:[...new Set([...old.ads,...item.ads])], text:old.text || item.text,
      since:[old.since,item.since].filter(day=>day!==null).sort()[0] ?? null } : item)
  }
  return [...pages.values()]
}

/** One word in one country. `cursor` is where its next page starts. `left` is about how many pages are still to read, once the provider said it. */
type Line = { word: string; country: string; cursor: string | null; left: number | null }
/** What one search found until now. `waiting` starts with the next page to read. `cut` says that a list went on past the longest cursor. `country` is the first one. */
export type Results = { deep: boolean; country: string; waiting: Line[]; businesses: Business[]; pages: number; credits: number; cut: boolean }

export const newSearch = (words: string[], countries: string[], deep: boolean): Results => ({ deep, country:countries[0], businesses:[], pages:0, credits:0, cut:false,
  waiting:words.flatMap(word => countries.map(country => ({ word, country, cursor:null, left:null }))) })

/** Adds the page of the first line. The line then waits behind the others, because first pages bring more new businesses than later ones. */
export function addPage(now: Results, page: { businesses: Business[]; cursor: string | null; pages: number | null; cut: boolean; credits: number }): Results {
  const [line,...rest] = now.waiting, left = line.cursor ? line.left : page.pages
  return { ...now, businesses:mergeBusinesses(now.businesses,page.businesses), pages:now.pages+1, credits:now.credits+page.credits, cut:now.cut || page.cut,
    waiting:page.cursor ? [...rest,{ ...line, cursor:page.cursor, left:left && Math.max(1,left-1) }] : rest }
}

/** About how many pages the whole search has. Null until every line was read once. */
export const allPages = ({ pages, waiting }: Results) => waiting.every(line => line.left) ? waiting.reduce((sum,line) => sum+line.left!,pages) : null

/** `credits` is null when nobody knows the price. The database counts that as one. `pages` is about how many pages the provider has for a first page. */
type BusinessSearch = { state: 'complete'; credits: number | null; businesses: Business[]; cursor: string | null; cut: boolean; pages: number | null }
  | { state: 'restricted' | 'credits_exhausted' | 'paused' | 'failed'; credits: number | null }

const refusals: Record<number, 'restricted' | 'credits_exhausted' | 'paused'> = { 401:'restricted', 403:'restricted', 402:'credits_exhausted', 429:'paused' }

/** Asks ScrapeCreators once for active ads. It never repeats a request, because each one can cost a credit. */
export async function searchBusinesses({ word, country, cursor }: { word: string; country: string; cursor: string | null },
  key: string, request: typeof fetch = fetch): Promise<BusinessSearch> {
  const url = new URL('https://api.scrapecreators.com/v1/facebook/adLibrary/search/ads')
  for (const [name,value] of Object.entries({ query:word, country, status:'ACTIVE', ...(cursor && { cursor }) })) url.searchParams.set(name,value)
  const response = await request(url,{ headers:{ 'x-api-key':key }, signal:AbortSignal.timeout(40_000), redirect:'error' }).catch(()=>null)
  if (!response) return { state:'failed', credits:null }
  const answer = object(await response.json().catch(()=>null)), credits = count(answer.credits_charged)
  const refused = refusals[response.status] ?? refusals[Number(answer.errorStatus)]
  if (refused) return { state:refused, credits:credits ?? 0 }
  if (!response.ok || answer.success === false || answer.error || !Array.isArray(answer.searchResults)) return { state:'failed', credits }
  const ads = answer.searchResults, total = count(answer.searchResultsCount)
  const next = typeof answer.cursor === 'string' && answer.cursor !== cursor && ads.length ? answer.cursor : ''
  // shortcut: a cursor grows with each page and must fit in an address, so a search ends near 1,500 ads per word and country. Send it by POST once a real test shows that this works.
  const cut = next.length > 8000
  return { state:'complete', credits, businesses:mergeBusinesses([],ads.flatMap(ad=>readAd(ad,word,country))), cursor:cut ? null : next || null, cut,
    pages:total && ads.length ? Math.ceil(total/ads.length) : null }
}
