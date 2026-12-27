import assert from 'node:assert/strict'
import { test } from 'node:test'
import { searchPage } from './response.ts'

const row={kind:'task',id:'1',title:'Launch',href:'/w/1/operations/tasks?task=1'}

test('a search answer keeps only what it should contain',()=>{
  assert.deepEqual(searchPage({results:[row,{...row,subtitle:'Client',extra:1}],nextCursor:'abc',partial:true,other:1}),
    {results:[{...row,subtitle:undefined},{...row,subtitle:'Client'}],nextCursor:'abc',partial:true})
  assert.deepEqual(searchPage({results:[]}),{results:[],nextCursor:undefined,partial:undefined})
})

test('links that leave the portal and broken answers are refused',()=>{
  for (const href of ['https://evil.test','//evil.test','/\\evil.test','/a\\b','javascript:alert(1)','w/1','','/a\u0000b','/a\nb',7,undefined])
    assert.throws(()=>searchPage({results:[{...row,href}]}),String(href))
  for (const answer of [null,'text',{},{results:'x'},{results:[null]},{results:[{...row,kind:'user'}]},{results:[{...row,kind:'toString'}]},{results:[{...row,id:1}]},
    {results:[{...row,title:undefined}]},{results:[{...row,subtitle:2}]},{results:Array(51).fill(row)},{results:[],nextCursor:4},{results:[],partial:'yes'}])
    assert.throws(()=>searchPage(answer),JSON.stringify(answer))
})
