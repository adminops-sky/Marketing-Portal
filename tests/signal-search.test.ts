import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeSearch, searchPatterns } from '../modules/listening/scrapecreators.ts'
import { listQuery, sentimentChoices, textStart } from '../modules/listening/signal-labels.ts'

// What the database does with the patterns: every word must be somewhere in the stored text.
const finds=(term:string,text:string)=>searchPatterns(term).every(pattern=>new RegExp(pattern).test(normalizeSearch(text)))

test('a search finds normal Arabic, whatever way the letters were typed',()=>{
  for (const [term,text] of [
    ['خدمه','خدمة ممتازة'],['خدمة','خدمه ممتازه'],['مسئول','مسؤول المبيعات'],['مسؤول','مسئول المبيعات'],['موتمر','مؤتمر صحفي'],['رايعه','تجربة رائعة'],
    ['5000','السعر ٥٠٠٠ جنيه'],['٥٠٠٠','Price 5000'],['اسعار','الأسعار غالية'],['الأسعار','الاسعار غالية'],['مستشفى','مستشفي'],['سَعر','السعر'],
    ['\u200fسعر\u200f','السعر مناسب'],['سعر','الس\u200cعر'],
  ]) assert.ok(finds(term,text),term+' in '+text)
  assert.ok(!finds('خدمه','خدمات'))
  assert.ok(!finds('5000','٥٠٠'))
})

test('every word counts on its own, and signs are only signs',()=>{
  assert.ok(finds('سعر توصيل','التوصيل بنفس السعر'))
  assert.ok(finds('price  Delivery','Delivery at the same PRICE'))
  assert.ok(!finds('price delivery','The price is fine'))
  for (const sign of ['c++ (new)','50%_off','a|b','[x]','a\\b','^start$','***']) assert.ok(finds(sign,'say '+sign+' here'),sign)
  assert.ok(!finds('a.b','axb'))
  assert.deepEqual(searchPatterns(' \u200f '),[])
})

test('the way back keeps the choices of a list and nothing else',()=>{
  assert.equal(listQuery('q=%D8%B3%D8%B9%D8%B1&page=2&notice=saved&settings=topics&next=https://example.com').toString(),'q=%D8%B3%D8%B9%D8%B1&page=2')
  assert.equal(listQuery(undefined).toString(),'')
})

test('a retired sentiment stays readable, and the built-in ones have the colors of the charts',()=>{
  const choices=sentimentChoices([{code:'custom_1',name:'Hopeful',archived:true}])
  assert.deepEqual(choices.at(-1),{value:'custom_1',label:'Hopeful',retired:true})
  assert.deepEqual(choices.find(({value})=>value==='negative'),{value:'negative',label:'Negative',color:'#b65f59'})
})

test('the start of a text never ends in half an emoji',()=>{
  assert.equal(textStart('  Great 🏠🏠 homes',8),'Great 🏠🏠')
  assert.equal(textStart('Great 🏠🏠 homes',7),'Great 🏠')
  assert.equal(textStart('سعر',40),'سعر')
})
