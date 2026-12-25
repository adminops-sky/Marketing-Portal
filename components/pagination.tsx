import Link from 'next/link'
import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'

type PageExtent =
  | {total:number; size:number; hasNext?:never}
  | {hasNext:boolean; total?:never; size?:never}

export function Pagination({label,page,total,size,hasNext,href,className,noun,linkComponent:PageLink=Link}: PageExtent & {
  label:string; page:number; noun?:string; href:(page:number)=>string; className?:string
  linkComponent?:(props:{href:string;prefetch?:boolean;className:string;children:ReactNode})=>ReactNode
}) {
  const last = total === undefined ? undefined : Math.max(1, Math.ceil(total/size))
  const current = Math.min(page, last ?? page)
  const next = last === undefined ? hasNext : page < last
  const style = buttonVariants({variant:'outline',size:'lg'})
  return <nav className={className ? 'pagination '+className : 'pagination'} aria-label={label}>
    <span className="pagination-position">{total!==undefined && total>0 && <><strong>{(current-1)*size+1}–{Math.min(current*size,total)}</strong> of {total.toLocaleString('en-GB')}{noun && ' '+noun} <span aria-hidden="true">·</span> </>}
      Page <strong>{current}</strong>{last!==undefined && <> of {last}</>}</span>
    {(page>1 || next) && <div className="pagination-controls">
      {page>1 ? <PageLink prefetch={false} className={style} href={href(Math.min(page-1,last ?? page))}><ChevronLeft aria-hidden="true"/>Previous</PageLink>
        : <span className={style} aria-disabled="true"><ChevronLeft aria-hidden="true"/>Previous</span>}
      {next ? <PageLink prefetch={false} className={style} href={href(page+1)}>Next<ChevronRight aria-hidden="true"/></PageLink>
        : <span className={style} aria-disabled="true">Next<ChevronRight aria-hidden="true"/></span>}
    </div>}
  </nav>
}
