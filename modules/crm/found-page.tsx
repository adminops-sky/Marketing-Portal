import { ArrowUpRight } from 'lucide-react'
import type { LeadSource } from './journey'

/** The page of a business from Find businesses. The database writes this address from the page number. Any other text stays text. */
export const isFoundPage=({page}:LeadSource)=>/^https:\/\/www\.facebook\.com\/[0-9]{5,32}$/.test(page ?? '')

export const FoundPage=({page}:{page:string})=><a className="inline-flex items-center gap-1 underline underline-offset-4" href={page} target="_blank" rel="noreferrer">
  Open page<ArrowUpRight size={14} aria-hidden/></a>
