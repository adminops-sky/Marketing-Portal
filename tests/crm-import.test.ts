import assert from 'node:assert/strict'
import test from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { accounts, readAccount } from '../modules/crm/import-api.ts'
import { batchId, mapRows, matchColumns, matchNames, objectSheet, readImport, tableFor } from '../modules/crm/import-data.ts'
import type { Field } from '../modules/crm/journey.ts'

test('CRM CSV handles BOM, multilingual quoted values, embedded newlines and owner/stage overrides',async()=>{
  const csv = '\uFEFFRecord ID,Full Name,Phone,Owner,Stage,Note,Budget,Terms,Choices,Received at\r\n001,"Ali, علي",01023456789,Old,Open,"First\n""Second""",0,no,A|B,\r\n'
  const [sheet] = await readImport(new File([csv],'leads.csv'))
  const table = tableFor(sheet.data)
  const fields:Field[] = [
    {id:'b',type:'number',label:'Budget',target:'lead',section:''},
    {id:'t',type:'checkbox',label:'Terms',target:'contact',section:''},
    {id:'c',type:'multi',label:'Choices',target:'lead',section:''},
  ]
  const columns = matchColumns(table.headers,fields)
  const result = mapRows(table,columns,{'owner:Old':'eligible','stage:Open':'new'},fields)
  assert.deepEqual(result,[{ref:'001',name:'Ali, علي',phone:'01023456789',owner:'eligible',stage:'new',
    note:'First\n"Second"',fields:{b:0,t:false,c:['A','B']}}])
  assert.throws(()=>mapRows(table,{...columns,Owner:'name'},{},fields),/only once/)
  // The lead file of Meta marks its numbers, and the same lead may have arrived already.
  assert.deepEqual(mapRows({headers:['id','phone_number'],rows:[['l:123','p:+201000000000'],['long: 5','01023456789']]} as typeof table,{id:'ref',phone_number:'phone'},{},[]),
    [{ref:'123',phone:'+201000000000'},{ref:'long: 5',phone:'01023456789'}])
  assert.equal(matchColumns(['Phone'],fields,{Phone:'field:removed'}).Phone,'')
  assert.equal(matchColumns(['Phone'],fields,{Phone:''}).Phone,'')
})

test('CRM file of 8X matches its headings, people, tags and dates',async()=>{
  const field = (id:string,label:string,type:Field['type'],choices?:string[]):Field=>({id,label,type,choices,target:'lead',section:''})
  const fields = [field('rating','Rating','select',['Hot','Qualified','Warm','Not Qualified','Cold']),
    field('origin','8X source','text'),field('born','Date of birth','date')]
  const [sheet] = await readImport(new File([[
    'ID,Full Name,Mobile Number,Lead Stage,Lead Rating,Assigned To,Sales,Interests,Campaigns,Creation Date,Last Comment,Next Follow Up,Tags,Lead Source,Date of birth,Status',
    '1,Mona,01000000001,fresh lead,hot,Sara  Adel,Somebody,Villa,Spring,"Dec 30, 2026 | 12:17 AM",Call | 10:30,05/06/2026,"VIP, Chalet",Facebook,5/6/1990,Active',
    '2,Ali,01000000002,Follow Up,None,Left Long Ago,Somebody,Flat,,30/12/2026,,,,,,Active',
    '3,Nour,01000000003,Follow Up,Maybe,Two People,Somebody,Flat,,2026-12-30,,,a|b,,,Active'].join('\n')],'8x.csv'))
  const table = tableFor(sheet.data), columns = matchColumns(table.headers,fields)
  assert.deepEqual(columns,{ID:'ref','Full Name':'name','Mobile Number':'phone','Lead Stage':'stage','Lead Rating':'field:rating','Assigned To':'owner',Sales:'',
    Interests:'interest',Campaigns:'campaign','Creation Date':'received','Last Comment':'note','Next Follow Up':'followup',Tags:'tags','Lead Source':'field:origin',
    'Date of birth':'field:born',Status:''},'of two columns for one field the first counts')
  const named = matchNames(table,columns,{stage:[{id:'new',name:'Fresh Lead'},{id:'follow',name:'Follow Up'}],
    owner:[{id:'s',name:'Sara Adel'},{id:'x',name:'Two People'},{id:'y',name:'Two people'}]})
  assert.deepEqual(named,{'stage:fresh lead':'new','stage:Follow Up':'follow','owner:Sara  Adel':'s'},'a name of two people stays open')
  assert.deepEqual(mapRows(table,columns,named,fields),[
    {ref:'1',name:'Mona',phone:'01000000001',stage:'new',owner:'s',interest:'Villa',campaign:'Spring',received:'Dec 30, 2026 12:17 AM',note:'Call | 10:30',
      followup:'05/06/2026',tags:['VIP','Chalet'],fields:{rating:'Hot',origin:'Facebook',born:'1990-06-05'}},
    {ref:'2',name:'Ali',phone:'01000000002',stage:'follow',interest:'Flat',received:'30/12/2026',fields:{rating:''}},
    {ref:'3',name:'Nour',phone:'01000000003',stage:'follow',interest:'Flat',received:'2026-12-30',tags:['a','b'],fields:{rating:'Maybe'}}])
  // The exact name of a field comes before a guess, wherever its column stands.
  assert.deepEqual(matchColumns(['Status','Stage','Comment','Note'],[]),{Status:'',Stage:'stage',Comment:'',Note:'note'})
  // A field with the same name as the column comes before the other names, and a saved choice before both.
  assert.equal(matchColumns(['Source'],[...fields,field('own','Source','text')]).Source,'field:own')
  assert.deepEqual(matchColumns(['Sales','Agent'],fields,{Agent:'owner'}),{Sales:'',Agent:'owner'})
  // Excel has no time zone, so its dates are times in Cairo like the others.
  assert.deepEqual(tableFor([['Created At'],[new Date('2026-12-30T00:17:00Z')]]).rows,[['2026-12-30T00:17:00.000']])
})

test('CRM workbook supports selecting a non-first sheet and reading platform submissions',async()=>{
  const sheet = (value:string)=>strToU8(`<worksheet><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Submission ID</t></is></c></row>
    <row r="2"><c r="A2" t="n"><v>${value}</v></c></row>
    </sheetData></worksheet>`)
  const xlsx = zipSync({
    'xl/workbook.xml':strToU8('<workbook><sheets><sheet name="CRM" sheetId="1" r:id="rId1"/><sheet name="Social" sheetId="2" r:id="rId2"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels':strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/><Relationship Id="rId2" Target="worksheets/sheet2.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>'),
    'xl/worksheets/sheet1.xml':sheet('123'),
    'xl/worksheets/sheet2.xml':sheet('456'),
  })
  const sheets = await readImport(new File([new Uint8Array(xlsx)],'export.xlsx'))
  assert.deepEqual(sheets.map(sheet=>sheet.sheet),['CRM','Social'])
  const table = tableFor(sheets[1].data)
  assert.deepEqual(mapRows(table,matchColumns(table.headers,[]),{},[]),[{submission:'456'}])
})

test('CRM file parsing fails closed on oversized batches, ambiguous columns and malformed CSV',async()=>{
  assert.throws(()=>tableFor([['a','a'],['1','2']]),/distinct/)
  assert.throws(()=>tableFor([['a'],['1','2']]),/extra/)
  const [sheet] = await readImport(new File(['id,name\n'+'1,customer\n'.repeat(250)],'export.csv'))
  assert.equal(tableFor(sheet.data).rows.length,250)
  assert.throws(()=>tableFor(sheet.data,100),/100/)
  const run='0b0e7a52-6a3b-4c1d-9f00-aaaaaaaaaaaa'
  assert.equal(batchId(run,12),'0b0e7a52-6a3b-4c1d-9f00-000000000012')
  await assert.rejects(readImport(new File(['id,name\n1,"broken'],'export.csv')),/quotation/)
})

test('CRM read-only connection lists scoped accounts and repeats one GET after interruption',async t=>{
  const previous = process.env.CRM_IMPORT_CONNECTIONS
  t.after(()=>{if(previous)process.env.CRM_IMPORT_CONNECTIONS=previous;else delete process.env.CRM_IMPORT_CONNECTIONS})
  const source = {source:'History',account:'archive'}
  const endpoint = {...source,wid:'a',url:'https://crm.invalid/records',token:'test-token'}
  process.env.CRM_IMPORT_CONNECTIONS = JSON.stringify([endpoint])
  assert.deepEqual(accounts('a'),[source])
  assert.deepEqual(accounts('b'),[],'nothing is offered without a connection')
  const filters = {recordType:'lead' as const,form:'Vehicles',from:'2026-03-01',to:'2026-03-31'}
  const fixture = [{ref:'L-01',recordType:'lead',name:'Example lead',phone:'+12025550101',interest:'Test drive',campaign:'Spring',
    platform:'Facebook',platformAccount:'Sample ads',form:'Vehicles',submission:'F-01',received:'2026-03-10T10:00:00Z'}]
  const table = tableFor(objectSheet(fixture).data)
  const apiRows = mapRows(table,matchColumns(table.headers,[]),{},[])
  assert.equal(apiRows[0].submission,'F-01')
  const [sheet] = await readImport(new File([[
    'Record ID,Record type,Name,Phone,Interest,Campaign,Platform,Platform account,Form,Submission ID,Received at',
    'L-01,lead,Example lead,+12025550101,Test drive,Spring,Facebook,Sample ads,Vehicles,F-01,2026-03-10T10:00:00Z',
  ].join('\n')],'crm.csv'))
  const file = tableFor(sheet.data)
  assert.deepEqual(mapRows(file,matchColumns(file.headers,[]),{},[]),apiRows)
  let calls=0
  t.mock.method(globalThis,'fetch',async(url:URL,init:RequestInit)=>{
    calls++
    assert.equal(init.method,'GET')
    assert.equal(init.redirect,'error')
    assert.equal(init.body,undefined)
    assert.equal(url.origin,'https://crm.invalid')
    assert.equal(url.searchParams.get('form'),'Vehicles')
    if(calls===1) throw Error('interrupted')
    return Response.json({rows:fixture})
  })
  const request = {...source,...filters}
  await assert.rejects(readAccount('b',request))
  await assert.rejects(readAccount('a',{...request,from:'2026-04-01'}))
  await assert.rejects(readAccount('a',request),/interrupted/)
  assert.deepEqual(await readAccount('a',request),fixture)
  process.env.CRM_IMPORT_CONNECTIONS = JSON.stringify([{...endpoint,url:'http://crm.invalid/'}])
  await assert.rejects(readAccount('a',request))
  assert.deepEqual(accounts('a'),[],'a setting that cannot be read keeps the page open')
  assert.equal(calls,2)
})
