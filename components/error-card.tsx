'use client'

import Link from 'next/link'
import { CircleAlert } from 'lucide-react'
import { Button, buttonVariants } from './ui/button'

/** `retry` asks the server again. `reset` would only show the same failure once more.
 * The browser remembers code that did not arrive, so only a new page asks for it again. */
export function ErrorCard({error,retry}:{error:Error & {digest?:string};retry:()=>void}) {
  return <section className="entry-card exception-card">
    <CircleAlert size={25} aria-hidden="true"/>
    <h1>This page couldn’t load</h1>
    <p>Try loading the page again. If it still fails, contact your workspace administrator.</p>
    {error.digest && <p><small>Support reference <bdi>{error.digest}</bdi></small></p>}
    <div className="exception-actions"><Button type="button" onClick={error.name==='ChunkLoadError' ? ()=>window.location.reload() : retry}>Try again</Button><Link className={buttonVariants({variant:'outline',size:'lg'})} href="/">Back to Marketing Portal</Link></div>
  </section>
}
