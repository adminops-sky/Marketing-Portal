import assert from 'node:assert/strict'
import test from 'node:test'
import type { Role, TaskState } from './contracts.ts'
import { taskPeople, taskRights, taskRisk } from './task-rules.ts'

const me = 'me', other = 'other'
const viewer = (role:Role, more:Partial<Parameters<typeof taskRights>[0]> = {}) => ({user:me,role,department:'SALES',level:'editor' as const,team:new Set<string>(),...more})
const task = (status:TaskState, assignee:string|null = me, more = {}) => ({status,assignee,created_by:other,reviewed_at:null,...more})
const member = {member_role:'member',department_code:'SALES'}
const leader = viewer('member',{team:new Set([me,other])})

test('a Member finishes only what they made for themselves, and never approves it', () => {
  const mine = {created_by:me}, moves = (...args:Parameters<typeof task>) => taskRights(viewer('member'),task(...args),member).moves
  assert.deepEqual(moves('doing'), ['review','todo'])
  assert.deepEqual(moves('doing',me,mine), ['review','done','todo','cancelled'])
  assert.deepEqual(moves('todo',me,mine), ['doing','backlog','cancelled'])
  assert.deepEqual(moves('review',me,mine), ['changes','cancelled'])
  assert.deepEqual(moves('review'), [])
  // Sent back means checked again, and an approved task is no longer theirs to change.
  assert.deepEqual(moves('changes',me,{...mine,reviewed_at:'2027-01-01'}), ['doing','review'])
  assert.deepEqual(moves('approved',me,mine), [])
  assert.deepEqual(moves('todo',other,mine), [])
  assert.deepEqual(taskRights(viewer('member'),task('review',other,mine),member), {give:false,moves:[],review:false,sendBack:false,edit:false,remove:false})
})

test('a CRM leader leads the people of the team as a Team lead does, but deletes nothing', () => {
  const theirs = taskRights({...leader,level:'full'},task('review',other),member)
  assert.deepEqual(theirs, {give:true,moves:['approved','changes','cancelled'],review:true,sendBack:true,edit:true,remove:false})
  assert.deepEqual(taskRights(leader,task('done',other),member), {give:true,moves:[],review:true,sendBack:false,edit:false,remove:false})
  // Their own tasks they finish alone, but they do not approve them or change what somebody else gave them.
  assert.deepEqual(taskRights(leader,task('doing')), {give:true,moves:['review','done','todo','cancelled'],review:false,sendBack:false,edit:false,remove:false})
  assert.deepEqual(taskRights(leader,task('review')).moves, ['changes','cancelled'])
  // Also when nobody else is in the team.
  assert.deepEqual(taskRights(viewer('member',{team:new Set([me])}),task('doing')).moves, ['review','done','todo','cancelled'])
  // Not somebody outside the team, and not a task without a person.
  for (const assignee of ['stranger',null]) assert.equal(taskRights(leader,task('todo',assignee),member).give, false)
})

test('the portal role decides as before', () => {
  assert.equal(taskRights(viewer('lead'),task('todo',other),member).give, true)
  assert.equal(taskRights(viewer('lead'),task('todo',other),{...member,department_code:'DESIGN'}).give, false)
  assert.equal(taskRights(viewer('lead'),task('todo',other),{...member,member_role:'head'}).give, false)
  assert.equal(taskRights(viewer('lead'),task('todo',null)).give, true)
  assert.equal(taskRights(viewer('lead',{level:'full'}),task('todo',other),member).remove, true)
  assert.equal(taskRights(viewer('owner'),task('review',other),{member_role:'owner',department_code:null}).review, false)
  for (const none of [viewer('viewer'),viewer('owner',{level:'view'})]) assert.deepEqual(taskRights(none,task('review',other,{created_by:me}),member),
    {give:false,moves:[],review:false,sendBack:false,edit:false,remove:false})
})

test('nobody but an Owner or Admin changes a task that somebody else gave them', () => {
  const edit = (role:Role, more = {}) => taskRights(viewer(role),task('todo',me,more)).edit
  assert.deepEqual([edit('lead'),edit('head'),edit('md'),edit('owner'),edit('admin')], [false,false,false,true,true])
  assert.equal(edit('member',{created_by:me}), true)
  assert.equal(taskRights(viewer('member'),task('done',me,{created_by:me})).edit, false)
})

test('the database says who is offered, and who is led only through a CRM team', () => {
  const people = [{member_id:me,...member},{member_id:other,...member},{member_id:'designer',member_role:'member',department_code:'DESIGN'}]
  const ids = (result:ReturnType<typeof taskPeople>) => [result.offered.map(({member_id})=>member_id),[...result.team]]
  assert.deepEqual(ids(taskPeople(viewer('member'),people,[me])), [[me],[]])
  assert.deepEqual(ids(taskPeople(viewer('member'),people,[me,other,'designer'])), [[me,other,'designer'],[other,'designer']])
  assert.deepEqual(ids(taskPeople(viewer('lead'),people,[me,other,'designer'])), [[me,other,'designer'],['designer']])
  // The designer may not work on tasks any more: nobody gives them a new one, and the leader can still take the old one back.
  assert.deepEqual(ids(taskPeople(viewer('member'),people,[me,other],true)), [[me,other],[me,other,'designer']])
  assert.deepEqual(ids(taskPeople(viewer('lead'),people)), [[me,other],[]])
  assert.deepEqual(ids(taskPeople(viewer('member'),people)), [[me],[]])
})

test('a risk says its reason', () => {
  const text = (risk:number, due:string|null) => { const mark=taskRisk(risk,due,'2026-12-29'); return mark && mark.level+': '+mark.reason }
  assert.deepEqual([text(4,'2026-12-20'),text(3,'2026-12-29'),text(3,'2026-12-30'),text(2,'2027-01-01'),text(1,'2027-01-05'),text(0,'2027-01-05'),text(0,null)],
    ['High: Late','High: Due today, not started','High: Due tomorrow, not started','Medium: Due in 3 days, not started','Medium: 5 or more tasks on this day',null,null])
})
