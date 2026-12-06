import type { CommandCenterAnalytics } from './command-center-data'
import { activityRangeDays, type chartPeriod } from './command-center-period'
import type { Role } from './contracts'
import type { AnalyticsTaskPage } from './task-analytics'

const team = [
  ['Leila Hassan','Creative lead','lead','Creative'],
  ['Karim Fawzy','Digital strategist','member','Digital'],
  ['Mariam Adel','Account manager','manager','Account Management'],
  ['Youssef Nabil','Production coordinator','member','Production'],
  ['Salma Amin','Listening analyst','analyst','Digital'],
  ['Omar Farid','Copywriter','member','Creative'],
] as const satisfies readonly [string,string,Role,string][]

const clientNames = ['Harbor Retail','Northline Mobility','Fieldwork Studio']
const projectNames = ['Spring campaign','EV launch','Community listening','Studio refresh']

type Status = AnalyticsTaskPage['rows'][number]['status']
const assignments = [
  ['Map competitor launches','done',0,1,5],
  ['Review campaign landing-page copy','review',5,0,null],
  ['Prepare social creative variants','doing',0,0,null],
  ['Send the campaign performance recap','approved',2,0,4],
  ['Update the launch brief','doing',2,1,null],
  ['Revise the audience segmentation','changes',1,2,null],
  ['Outline the paid-media experiment','todo',1,1,null],
  ['Collect production references','backlog',3,3,null],
  ['Review the weekly listening summary','doing',4,2,null],
  ['Approve the video storyboard','approved',3,1,5],
  ['Publish the channel reporting notes','done',4,2,4],
  ['Confirm the shoot schedule','review',3,3,null],
  ['Draft the retail display copy','done',5,0,3],
  ['Review community question themes','approved',4,2,4],
  ['Design the launch email','doing',0,1,null],
  ['Plan creator outreach','todo',2,0,null],
  ['Check campaign tracking links','review',1,1,null],
  ['Write product FAQs','approved',5,1,5],
  ['Edit the interview cut','changes',3,3,null],
  ['Write the weekly client update','done',2,0,4],
  ['Deliver the display assets','approved',0,3,4],
  ['Tag recurring delivery questions','backlog',4,2,null],
  ['Proofread the launch captions','todo',5,1,null],
  ['Prepare the social performance report','done',1,2,5],
] as const satisfies readonly [string,Status,number,number,number|null][]

const projectClients = [0,1,0,2]
const dateKey = (date:Date) => date.toISOString().slice(0,10)
const id = (index:number) => '00000000-0000-4000-8000-'+String(index).padStart(12,'0')
const finished = (status:Status) => status==='approved' || status==='done'

function workload(rows: {status:Status; rating:number|null; due:string}[],today:string) {
  const rated = rows.flatMap(row=>row.rating===null ? [] : [row.rating])
  const ratingPoints = rated.reduce((sum,rating)=>sum+rating,0)
  const done = rows.filter(row=>finished(row.status)).length
  const review = rows.filter(row=>row.status==='review').length
  return {
    assigned:rows.length,active:rows.length-done-review,review,finished:done,
    overdue:rows.filter(row=>!finished(row.status) && row.due<today).length,
    rated:rated.length,rating:rated.length ? Math.round(ratingPoints*10/rated.length)/10 : null,
    rating_points:ratingPoints,
    ratings:[1,2,3,4,5].map(score=>rated.filter(rating=>rating===score).length),
  }
}

export function dashboardSample({unit,date,end,today}:ReturnType<typeof chartPeriod>) {
  const start = unit==='year' ? date.slice(0,4)+'-01-01' : unit==='month' ? date.slice(0,7)+'-01' : date
  const length = unit==='range' ? activityRangeDays(date,end) : unit==='day' ? 24 : unit==='month' ? 31 : 12
  const dates = Array.from({length},(_,index)=>{
    const point = new Date(start+'T00:00:00Z')
    if (unit==='day') point.setUTCHours(index)
    if (unit==='month' || unit==='range') point.setUTCDate(point.getUTCDate()+index)
    if (unit==='year') point.setUTCMonth(index)
    return point.toISOString().slice(0,unit==='day'?16:10)
  }).filter(day=>day.slice(0,10)<=today && (unit!=='month'||day.slice(0,7)===start.slice(0,7)))

  const rows = assignments.map(([title,status,assignee,project,rating],index)=>{
    const due = new Date(today+'T12:00:00Z')
    due.setUTCDate(due.getUTCDate() + ((index*3)%17)-4)
    const createdAt = Math.floor(index*dates.length/(assignments.length+3))
    const reviewLead = 1 + (index%3)
    const completedAt = finished(status) ? Math.min(dates.length-1,createdAt+reviewLead) : null
    return {
      id:id(index+100),title,status,person:id(assignee+1),due:dateKey(due),
      seconds:(18+(index*27)%180)*60,project,rating,createdAt,completedAt,
    }
  })

  const members:CommandCenterAnalytics['members'] = team.map(([name,jobTitle,role,department],index)=>{
    const person = id(index+1)
    const tasks = rows.filter(row=>row.person===person)
    const taskSeconds = tasks.reduce((sum,task)=>sum+task.seconds,0)
    return {
      id:person,name,jobTitle,role,department,...workload(tasks,today),
      capacity:32,seconds:taskSeconds+3600*(index+2),taskSeconds,
      progress:dates.map((day,point)=>{
        const created = tasks.filter(task=>task.createdAt===point)
        const completed = tasks.filter(task=>task.completedAt===point)
        const events = new Map<string,string[]>()
        for (const task of tasks) {
          if (task.createdAt===point) events.set('backlog',[...(events.get('backlog')??[]),task.title])
          if (task.status!=='backlog' && (task.completedAt??task.createdAt+1)===point) {
            events.set(task.status,[...(events.get(task.status)??[]),task.title])
          }
        }
        return {
          day,created:tasks.filter(task=>task.createdAt<=point).length,
          total:tasks.filter(task=>task.completedAt!==null && task.completedAt<=point).length,
          createdTitles:created.slice(0,4).map(task=>task.title),
          completedTitles:completed.slice(0,4).map(task=>task.title),
          statuses:Object.fromEntries([...events].map(([status,titles])=>[status,titles.length])),
          statusTitles:Object.fromEntries([...events].map(([status,titles])=>[status,titles.slice(0,4)])),
        }
      }),
    }
  })
  const projects = projectNames.map((name,index)=>{
    const tasks = rows.filter(row=>row.project===index)
    return {id:id(index+200),name,assigned:tasks.length,finished:tasks.filter(task=>finished(task.status)).length}
  })
  const accounts = clientNames.map((name,index)=>{
    const tasks = rows.filter(row=>projectClients[row.project]===index)
    return {id:id(index+300),name,people:new Set(tasks.map(task=>task.person)).size,
      seconds:tasks.reduce((sum,task)=>sum+task.seconds,0)}
  })
  const signalSeries = dates.map((day,index)=>({day,total:(index%4)*4+(index*11)%13+5}))
  const signals = signalSeries.reduce((sum,point)=>sum+point.total,0)
  const positive = Math.round(signals*.47)
  const negative = Math.round(signals*.17)
  const inquiry = Math.round(signals*.13)
  const totals = workload(rows,today)
  const analytics:CommandCenterAnalytics = {
    members,projects,accounts,
    tasks:{
      ...totals,
      series:dates.map((day,point)=>({day,total:rows.filter(row=>row.createdAt===point).length})),
      breakdown:[{label:'Active',total:totals.active},{label:'In review',total:totals.review},{label:'Finished',total:totals.finished}],
      queue:rows.filter(row=>!finished(row.status)).slice(0,5).map(row=>({
        id:row.id,title:row.title,due:row.due,status:row.status,priority:'normal',person:row.person,
        project:projectNames[row.project],seconds:row.seconds,
      })),
    },
    listening:{
      series:signalSeries,signals,pending:Math.max(1,Math.round(signals*.2)),sources:5,lastSync:today+'T07:00:00Z',
      breakdown:[{label:'positive',total:positive},{label:'neutral',total:signals-positive-negative-inquiry},
        {label:'negative',total:negative},{label:'inquiry',total:inquiry}],
    },
  }
  const {active,review,finished:completed,rated,rating_points,ratings} = totals
  const missionTrend = Array.from({length:14},(_,bucket)=>{
    const day = new Date(today+'T12:00:00Z')
    day.setUTCDate(day.getUTCDate()+bucket-13)
    const sampleTasks = workload(rows.filter((_,index)=>Math.floor(index*14/(rows.length||1))===bucket),today)
    return {day:dateKey(day),active:sampleTasks.active,review:sampleTasks.review,finished:sampleTasks.finished}
  })
  return {
    analytics,rows,missionTrend,
    review:{mine:false,totals:{active,in_review:review,finished:completed,rated,rating_points,ratings}},
    timers:rows.filter(row=>row.status==='doing').slice(0,3).map((row,index)=>({
      id:row.id,state:index===2?'paused':'running',note:'',elapsed_seconds:480+137*index,
      resumed_at:null,tasks:{title:row.title},
    })),
  }
}
