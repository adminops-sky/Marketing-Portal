'use client'

import { taskStates } from './contracts'

export const taskChartStatuses = ['backlog','todo','doing','changes','review','approved','done','cancelled'] as const
export type TaskChartStatus = typeof taskChartStatuses[number]
export const taskStatusSeries = {
  backlog: {label:taskStates.backlog,color:'#81746e'},
  todo: {label:taskStates.todo,color:'#8274b0'},
  doing: {label:taskStates.doing,color:'var(--task-chart-active)'},
  changes: {label:taskStates.changes,color:'#bb6577'},
  review: {label:taskStates.review,color:'var(--primary)'},
  approved: {label:taskStates.approved,color:'#527a80'},
  done: {label:taskStates.done,color:'var(--task-chart-finished)'},
  cancelled: {label:taskStates.cancelled,color:'#ac6e46'},
}

export function TaskStatusLegend({hidden,onToggle,counts}:{
  hidden:readonly TaskChartStatus[];onToggle:(status:TaskChartStatus)=>void;counts?:Partial<Record<TaskChartStatus,number>>
}) {
  return <div className="task-chart-legend" role="group" aria-label="Task status series">
    {taskChartStatuses.map(status=><button key={status} type="button" className="chart-toggle"
      aria-pressed={!hidden.includes(status)} disabled={hidden.length===taskChartStatuses.length-1 && !hidden.includes(status)}
      onClick={()=>onToggle(status)}>
      <span className="chart-key" style={{background:taskStatusSeries[status].color}} aria-hidden="true"/>
      {taskStatusSeries[status].label}{counts && <strong>{counts[status]??0}</strong>}
    </button>)}
  </div>
}
