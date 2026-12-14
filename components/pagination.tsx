import Link from 'next/link'
import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'

export function Pagination({label,page,total,size,href,className,linkComponent:PageLink=Link}: {
  label:string; page:number; total:number; size:number; href:(page:number)=>string; className?:string
  linkComponent?:(props:{href:string;prefetch?:boolean;className:string;children:ReactNode})=>ReactNode
}) {
  const last = Math.max(1, Math.ceil(total/size))
  const current = Math.min(page, last)
  const style = buttonVariants({variant:'outline',size:'lg'})
  return <nav className={className ? 'pagination '+className : 'pagination'} aria-label={label}>
    <span className="pagination-position">{total>0 && <><strong>{(current-1)*size+1}–{Math.min(current*size,total)}</strong> of {total} <span aria-hidden="true">·</span> </>}
      Page <strong>{current}</strong> of {last}</span>
    {(last>1 || page>last) && <div className="pagination-controls">
      {page>1 ? <PageLink prefetch={false} className={style} href={href(Math.min(page-1,last))}><ChevronLeft aria-hidden="true"/>Previous</PageLink>
        : <span className={style} aria-disabled="true"><ChevronLeft aria-hidden="true"/>Previous</span>}
      {page<last ? <PageLink prefetch={false} className={style} href={href(page+1)}>Next<ChevronRight aria-hidden="true"/></PageLink>
        : <span className={style} aria-disabled="true">Next<ChevronRight aria-hidden="true"/></span>}
    </div>}
  </nav>
}
