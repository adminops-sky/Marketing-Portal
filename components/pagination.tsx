import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'

export function Pagination({label,page,total,size,href}: {
  label:string; page:number; total:number; size:number; href:(page:number)=>string
}) {
  const last = Math.max(1, Math.ceil(total/size))
  const current = Math.min(page, last)
  const style = buttonVariants({variant:'outline',size:'lg'})
  return <nav className="pagination" aria-label={label}>
    <span className="pagination-position">Page <strong>{current}</strong> of {last}</span>
    {(last>1 || page>last) && <div className="pagination-controls">
      {page>1 ? <Link className={style} href={href(Math.min(page-1,last))}><ChevronLeft aria-hidden="true"/>Previous</Link>
        : <span className={style} aria-disabled="true"><ChevronLeft aria-hidden="true"/>Previous</span>}
      {page<last ? <Link className={style} href={href(page+1)}>Next<ChevronRight aria-hidden="true"/></Link>
        : <span className={style} aria-disabled="true">Next<ChevronRight aria-hidden="true"/></span>}
    </div>}
  </nav>
}
