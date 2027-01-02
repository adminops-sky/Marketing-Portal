import test from 'node:test'
import assert from 'node:assert/strict'
import { joinWords, wordLimit } from './business-search.ts'
import { businessesText, suggestWords } from './market-words.ts'

const reply = (items: unknown) => async () => Response.json({ candidates:[{ content:{ parts:[{ text:JSON.stringify(items) }] } }] })
const ask = (request: typeof fetch) => suggestWords({ about:'Restaurants that deliver', countries:['EG','KW'] },{ provider:'gemini', key:'invented-key', request })

test('the description and the countries go to the provider, and only usable words come back', async () => {
  let sent = ''
  const words = await ask(async (...args) => { sent = String(args[1]!.body);return reply([{ word:' توصيل مجاني ' },{ word:'free delivery' },{ word:'Free Delivery' },{ word:'x' },{ word:'two\nlines' },{ word:5 },null])() })
  assert.deepEqual(words,['توصيل مجاني','free delivery'])
  assert.match(sent,/Restaurants that deliver/)
  assert.match(sent,/Egypt.*Kuwait/)
  assert.ok(!sent.includes('invented-key'))
})

test('phone numbers and email addresses are taken out of the description', () => {
  for (const [typed,left] of [
    ['Cafes like mona@cafe.example.test in Giza','Cafes like in Giza'],
    ['Cafes like mona @ cafe.example.test in Giza','Cafes like in Giza'],
    ['Call 010 1234 5678 or +20 (2) 2345-6789; delivery only','Call or ; delivery only'],
    ['Call 010–1234–5678 or 010\u20111234\u20115678 or 010\u200f1234\u200f5678 for delivery','Call or or for delivery'],
    ['Call 010,1234,5678 or 234 5678 for delivery','Call or for delivery'],
    ['مطاعم عائلية ٠١٠١٢٣٤٥٦٧٨ في الجيزة','مطاعم عائلية في الجيزة'],
    ['مطاعم عائلية ٠١٠ـ١٢٣٤ـ٥٦٧٨ في الجيزة','مطاعم عائلية في الجيزة'],
    ['Restaurants @ New Cairo, like @cafename','Restaurants @ New Cairo, like @cafename'],
    ['Plots of 100, 150, 200 metres, open 9:00-17:00','Plots of 100, 150, 200 metres, open 9:00-17:00'],
    ['Shops with 20 to 500 staff, open since 2019, hotline 19123','Shops with 20 to 500 staff, open since 2019, hotline 19123'],
  ]) assert.equal(businessesText.parse(typed),left)
  // Nothing about a business is left, so nothing is sent.
  assert.equal(businessesText.safeParse('01012345678 / 01112345678').success,false)
  assert.equal(businessesText.safeParse('a'.repeat(501)).success,false)
})

test('a refused or empty answer gives no words', async () => {
  assert.deepEqual(await ask(async () => new Response('no',{ status:401 })),[])
  assert.deepEqual(await ask(reply([]) as typeof fetch),[])
})

test('a list of words keeps the first of each and its order, up to the limit', () => {
  assert.deepEqual(joinWords('cafes','مطاعم','Cafes','gyms'),['cafes','مطاعم','gyms'])
  assert.equal(joinWords(...Array.from({ length:30 },(_,n) => 'word '+n)).length,wordLimit)
})
