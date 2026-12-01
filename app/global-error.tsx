'use client'

import { Button } from '@/components/ui/button'

import './globals.css'

export default function GlobalError({ error, reset }: { error:Error & {digest?:string}; reset:()=>void }) {
  return <html lang="en"><body><main className="entry"><section className="entry-card">
    <h1>Marketing Portal couldn’t start</h1>
    <p>Try loading the portal again. If it still fails, contact your administrator.</p>
    {error.digest && <p><small>Support reference <bdi>{error.digest}</bdi></small></p>}
    <Button type="button" onClick={reset}>Try again</Button>
  </section></main></body></html>
}
