import assert from 'node:assert/strict'
import test from 'node:test'
import { classifySignals, keywordRulesSchema } from '../modules/listening/classify.ts'

test('workspace topic keywords work in English and Arabic',async()=>{
  const rules = keywordRulesSchema.parse({'charging network':['fast charger'],'قطع الغيار':['قطعة غيار'],safety:[]})
  const classified = await classifySignals([{external_id:'one',content:'Where is the fast charger?'},{external_id:'two',content:'هل توجد قطعة غيار؟'},{external_id:'three',content:'في حريق في السيارة'}],{provider:'off',keywords:rules})
  assert.equal(classified.get('one')?.topic,'charging network')
  assert.equal(classified.get('two')?.topic,'قطع الغيار')
  assert.equal(classified.get('three')?.topic,'safety')
  assert.equal(keywordRulesSchema.safeParse({unclassified:[]}).success,false)
})
