'use client'

import dynamic from 'next/dynamic'
import { Skeleton } from '@/components/ui/skeleton'

// The drawing code loads only on the pages that show a chart. A jump to a section keeps following it until the chart is there.
const loading=()=><Skeleton data-dashboard-loading="" className="h-72 w-full"/>

export const MemberProgressChart=dynamic(()=>import('./member-progress-chart').then(m=>m.MemberProgressChart),{loading})
export const CommandCenterCharts=dynamic(()=>import('./command-center-charts').then(m=>m.CommandCenterCharts),{loading})
export const TaskStatusTrend=dynamic(()=>import('./task-status-trend').then(m=>m.TaskStatusTrend),{loading})
