import assert from 'node:assert/strict'
import test from 'node:test'
import { pageNumber, pageSize, sizeParam, slicePage } from './page-size.ts'

test('only the offered page sizes are accepted',()=>{
  assert.deepEqual(['10','30','50','100'].map(pageSize),[10,30,50,100])
  for (const value of ['0','20','5000','-10','10.0',' 10',['10'],undefined]) assert.equal(pageSize(value),10)
  assert.deepEqual([sizeParam(10),sizeParam(100)],[{},{size:'100'}])
})

test('page numbers fall back to the first page',()=>{
  assert.equal(pageNumber('12'),12)
  for (const value of ['0','-1','1.5','x','100000',['2'],undefined]) assert.equal(pageNumber(value),1)
})

test('a page past the end shows the last page',()=>{
  const all=Array.from({length:25},(_,index)=>index)
  assert.deepEqual(slicePage(all,2,10),{rows:all.slice(10,20),page:2})
  assert.deepEqual(slicePage(all,9,10),{rows:all.slice(20),page:3})
  assert.deepEqual(slicePage([],4,10),{rows:[],page:1})
})
