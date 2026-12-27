'use client'

import dynamic from 'next/dynamic'
import { Skeleton } from '@/components/ui/skeleton'

// The drawing code loads only on the pages that show a chart.
const loading=()=><Skeleton className="h-72 w-full"/>

export const ActivityChart=dynamic(()=>import('./activity-chart').then(m=>m.ActivityChart),{loading})
