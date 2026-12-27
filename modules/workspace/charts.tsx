'use client'

import dynamic from 'next/dynamic'
import { Skeleton } from '@/components/ui/skeleton'

// The drawing code loads only on the pages that show a chart.
const loading=()=><Skeleton className="h-72 w-full"/>

export const MemberProgressChart=dynamic(()=>import('./member-progress-chart').then(m=>m.MemberProgressChart),{loading})
export const CommandCenterCharts=dynamic(()=>import('./command-center-charts').then(m=>m.CommandCenterCharts),{loading})
export const TaskProgressBars=dynamic(()=>import('./command-center-charts').then(m=>m.TaskProgressBars),{loading})
export const TaskStatusTrend=dynamic(()=>import('./task-status-trend').then(m=>m.TaskStatusTrend),{loading})
