import { buttonVariants } from '@/components/ui/button'
import Link from 'next/link'
import { MapPinOff } from 'lucide-react'
import { Brand } from '@/components/brand'

export default function NotFound() {
  return <main className="entry"><div className="entry-inner"><Brand/><section className="entry-card exception-card">
    <MapPinOff size={25} aria-hidden="true"/>
    <h1>Page unavailable</h1>
    <p>Check the address or ask your workspace admin whether you have access.</p>
    <Link className={buttonVariants({size:'lg'})} href="/">Back to Marketing Portal</Link>
  </section></div></main>
}
