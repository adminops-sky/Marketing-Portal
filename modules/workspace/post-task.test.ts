import assert from 'node:assert/strict'
import test from 'node:test'
import { postTask } from './post-task.ts'

test('a task from a post opens with a title and a priority that fit the post', () => {
  assert.deepEqual(postTask({alert_type:'possible emergency',sentiment:'negative'}), {title:'Answer a complaint',priority:'urgent'})
  assert.deepEqual(postTask({alert_type:'complaint',sentiment:'sarcasm'}), {title:'Answer a complaint',priority:'high'})
  // A person can still file a complaint under another feeling. The flag decides.
  assert.deepEqual(postTask({alert_type:'complaint',sentiment:'inquiry'}), {title:'Answer a complaint',priority:'high'})
  assert.deepEqual(postTask({alert_type:null,sentiment:'inquiry'}), {title:'Answer a question',priority:'normal'})
  assert.deepEqual(postTask({alert_type:null,sentiment:'positive'}), {title:'Follow up on a post',priority:'normal'})
  // Bad words about a competitor are not a complaint of the client.
  assert.deepEqual(postTask({alert_type:'complaint',sentiment:'negative',sources:{listening_purpose:'competitor'}}), {title:'Follow up on a post',priority:'normal'})
  assert.deepEqual(postTask({alert_type:'complaint',sentiment:'negative',sources:{listening_purpose:'community'}}), {title:'Answer a complaint',priority:'high'})
})
