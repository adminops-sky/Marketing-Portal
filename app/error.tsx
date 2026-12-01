'use client'

import { Button, buttonVariants } from '@/components/ui/button'

import Link from 'next/link'
import { CircleAlert } from 'lucide-react'

export default function ErrorScreen({ error, reset }: { error:Error & {digest?:string}; reset:()=>void }) {
  const reference = error.digest
  return <main className="entry"><section className="entry-card exception-card">
    <CircleAlert size={25} aria-hidden="true"/>
    <h1>This page couldn’t load</h1>
    <p>Try loading the page again. If it still fails, contact your workspace administrator.</p>
    {reference && <p><small>Support reference <bdi>{reference}</bdi></small></p>}
    <div className="exception-actions"><Button type="button" onClick={reset}>Try again</Button><Link className={buttonVariants({variant:'outline',size:'lg'})} href="/">Back to Marketing Portal</Link></div>
  </section></main>
}
