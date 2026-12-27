'use client'

import type { ComponentProps } from 'react'
import { ErrorCard } from '@/components/error-card'

export default function ErrorScreen(props:ComponentProps<typeof ErrorCard>) {
  return <main className="entry"><ErrorCard {...props}/></main>
}
