import assert from 'node:assert/strict'
import test from 'node:test'
import { csvRow } from '../modules/workspace/csv.ts'
import { reportSnapshot, reportWindow } from '../modules/listening/report-snapshot.ts'
import { cloudObjectId, detectFileFormat, maxAssetBytes } from '../modules/integrations/file-format.ts'

test('CSV quotes embedded delimiters and protects spreadsheet operators without changing seconds', () => {
  for (const value of ['=1+1','  +2','-1','@name','\tvalue','\rvalue','\nvalue']) {
    assert.equal(csvRow([value]),`"'${value}"\r\n`)
  }
  assert.equal(csvRow(['متابعة, "Task"\nDone',5400]),'"متابعة, ""Task""\nDone","5400"\r\n')
})

test('exports preserve frozen offsets and use an exclusive next-day fallback for legacy reports', () => {
  const legacy = {signals:5,negative:2,reviewed:1,sources:[],version:1}
  assert.deepEqual(reportWindow('2026-12-30','2026-12-31',reportSnapshot.parse(legacy)),
    {start:'2026-12-30T00:00:00Z',end:'2027-01-01T00:00:00.000Z'})
  const start = '2026-12-30T00:00:00+02:00'
  const end = '2027-01-01T00:00:00+02:00'
  const frozen = reportSnapshot.parse({...legacy,version:2,window_start:start,window_end:end})
  assert.deepEqual(reportWindow('2026-12-30','2026-12-31',frozen),{start,end})
  assert.equal(reportSnapshot.safeParse({...legacy,signals:null}).success,false)
})

test('asset reservations check MIME, signature, size and workspace-specific object keys', () => {
  const png = Uint8Array.of(137,80,78,71,13,10,26,10)
  const file = new Uint8Array(maxAssetBytes+1)
  file.set(png)
  assert.equal(detectFileFormat(file.subarray(0,maxAssetBytes),'image/png'),'png')
  assert.equal(detectFileFormat(file,'image/png'),null)
  assert.equal(detectFileFormat(png,'image/png'),null)
  assert.equal(detectFileFormat(file.subarray(0,32),'image/jpeg'),null)
  assert.equal(detectFileFormat(new Uint8Array(32),'image/png'),null)
  assert.notEqual(cloudObjectId('workspace-a','revision'),cloudObjectId('workspace-b','revision'))
})
