import test from 'node:test'
import assert from 'node:assert/strict'
import { joinWords, wordLimit } from './business-search.ts'
import { suggestWords } from './market-words.ts'

const reply = (items: unknown) => async () => Response.json({ candidates:[{ content:{ parts:[{ text:JSON.stringify(items) }] } }] })
const ask = (request: typeof fetch) => suggestWords({ about:'Restaurants that deliver', country:'EG' },{ provider:'gemini', key:'invented-key', request })

test('the description and the country go to the provider, and only usable words come back', async () => {
  let sent = ''
  const words = await ask(async (...args) => { sent = String(args[1]!.body);return reply([{ word:' توصيل مجاني ' },{ word:'free delivery' },{ word:'Free Delivery' },{ word:'x' },{ word:'two\nlines' },{ word:5 },null])() })
  assert.deepEqual(words,['توصيل مجاني','free delivery'])
  assert.match(sent,/Restaurants that deliver/)
  assert.match(sent,/Egypt/)
  assert.ok(!sent.includes('invented-key'))
})

test('a refused or empty answer gives no words', async () => {
  assert.deepEqual(await ask(async () => new Response('no',{ status:401 })),[])
  assert.deepEqual(await ask(reply([]) as typeof fetch),[])
})

test('a list of words keeps the first of each and its order, up to the limit', () => {
  assert.deepEqual(joinWords('cafes','مطاعم','Cafes','gyms'),['cafes','مطاعم','gyms'])
  assert.equal(joinWords(...Array.from({ length:30 },(_,n) => 'word '+n)).length,wordLimit)
})
