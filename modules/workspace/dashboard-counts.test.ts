import assert from 'node:assert/strict'
import test from 'node:test'
import { assignmentCounts } from './dashboard-counts.ts'

test('approval closes work, review remains open and cancelled work is excluded',()=>{
  assert.deepEqual(assignmentCounts({backlog:1,todo:2,doing:12,changes:1,review:3,approved:4,done:5,cancelled:8}),
    {active:16,in_review:3,finished:9,open:19,all:28})
})

test('empty and sparse assignment histograms have no missing counts',()=>{
  assert.deepEqual(assignmentCounts({}),{active:0,in_review:0,finished:0,open:0,all:0})
  assert.deepEqual(assignmentCounts({approved:2}),{active:0,in_review:0,finished:2,open:0,all:2})
})
