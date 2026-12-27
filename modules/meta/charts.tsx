'use client'

import dynamic from 'next/dynamic'
import { Skeleton } from '@/components/ui/skeleton'

// The drawing code loads only on the pages that show a chart.
const loading=()=><Skeleton className="h-72 w-full"/>
const line=()=><Skeleton className="h-10 w-full"/>

export const SocialTrend=dynamic(()=>import('./social-trend').then(m=>m.SocialTrend),{loading})
export const PlatformTrend=dynamic(()=>import('./social-trend').then(m=>m.PlatformTrend),{loading:line})
