'use client'

import dynamic from 'next/dynamic'
import { Skeleton } from '@/components/ui/skeleton'

// The drawing code loads only on the pages that show a chart.
const loading=()=><Skeleton className="h-72 w-full"/>

export const GoogleReportTrend=dynamic(()=>import('./report-trend').then(m=>m.GoogleReportTrend),{loading})
export const GoogleReportDetails=dynamic(()=>import('./report-details').then(m=>m.GoogleReportDetails),{loading})
