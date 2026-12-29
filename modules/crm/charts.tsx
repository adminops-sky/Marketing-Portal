'use client'

import dynamic from 'next/dynamic'

// The chart library loads only on a page that draws one.
export const ReportTrend=dynamic(()=>import('./report-charts').then(m=>m.ReportTrend))
export const BreakdownChart=dynamic(()=>import('./report-charts').then(m=>m.BreakdownChart))
