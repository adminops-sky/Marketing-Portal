import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextSort, sortRows, tableState } from './table-state.ts'

const read=(query:Record<string,string|string[]>,filters={q:'',status:''})=>
  tableState('/list',query,{sorts:['name','starts_on'],sort:'-starts_on',filters})

test('a list reads only known sizes and sorts from the address',()=>{
  assert.deepEqual([read({}).size,read({}).sort,read({}).page],[10,'-starts_on',1])
  assert.deepEqual([read({size:'50'}).size,read({sort:'name'}).sort,read({sort:'-name'}).sort],[50,'name','-name'])
  for (const query of [{size:'20'},{size:['50']},{sort:'id'},{sort:'--name'},{sort:['name']}] as Record<string,string|string[]>[])
    assert.deepEqual([read(query).size,read(query).sort],[10,'-starts_on'])
})

test('every change except a page change starts again at page 1',()=>{
  const list=read({size:'50',sort:'name',page:'4'},{q:'a b',status:''})
  assert.equal(list.page,4)
  assert.equal(list.href({page:'5'}),'/list?q=a+b&size=50&sort=name&page=5')
  assert.equal(list.href({size:'10'}),'/list?q=a+b&size=10&sort=name')
  assert.equal(list.href({sort:'-name'}),'/list?q=a+b&size=50&sort=-name')
  assert.equal(list.clear,'/list?size=50&sort=name')
  assert.equal(read({page:'2'}).clear,undefined)
})

test('a second list on a page has its own names and keeps the other choices',()=>{
  const list=tableState('/home',{taskPage:'3',taskSize:'30',page:'9',taskSort:'due'},
    {sorts:['due','title'],sort:'title',filters:{status:'todo'},keep:{period:'week'},prefix:'task',hash:'#tasks'})
  assert.deepEqual([list.page,list.size,list.sort],[3,30,'due'])
  assert.equal(list.href({page:'2'}),'/home?status=todo&period=week&taskSize=30&taskSort=due&taskPage=2#tasks')
  assert.equal(list.clear,'/home?period=week&taskSize=30&taskSort=due#tasks')
})

test('a heading sorts up, down, then returns to the usual order',()=>{
  const clicks=(usual:string,column:string)=>{
    const seen=[usual]
    while (seen.length<5) seen.push(nextSort({sort:seen.at(-1)!,usual},column))
    return seen.slice(1)
  }
  assert.deepEqual(clicks('-joined_at','name'),['name','-name','-joined_at','name'])
  // A column that starts with the highest.
  assert.deepEqual(clicks('due','-risk'),['-risk','risk','due','-risk'])
  // The usual order can be one of the columns. No click may leave the list as it was.
  assert.deepEqual(clicks('name','name'),['-name','name','-name','name'])
  assert.deepEqual(clicks('-starts_on','starts_on'),['starts_on','-starts_on','starts_on','-starts_on'])
})

test('rows without a value come last in both directions',()=>{
  const rows=[{name:'b',hours:2},{name:'',hours:null},{name:'a',hours:10}]
  const by=(sort:string)=>sortRows(rows,sort,(row,key)=>row[key as 'name'|'hours']).map(row=>row.name)
  assert.deepEqual([by('name'),by('-name'),by('hours'),by('-hours')],[['a','b',''],['b','a',''],['b','a',''],['a','b','']])
})
