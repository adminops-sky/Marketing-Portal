import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { PendingLink } from '@/components/pending-link'
import { buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { pageSizes } from '@/lib/page-size'

export type PageLink=(props:{href:string;prefetch?:boolean;className?:string;children:ReactNode;'data-keep'?:string;'aria-current'?:'true'})=>ReactNode

export function PageSizes({size,href,linkComponent:PageLink=PendingLink}:{size:number;href:(size:number)=>string;linkComponent?:PageLink}) {
  return <div className="pagination-size"><span aria-hidden="true">Rows</span>
    <div className="segmented" role="group" aria-label="Rows per page">{pageSizes.map(rows=>
      <PageLink key={rows} prefetch={false} data-keep={'size-'+rows} href={href(rows)} aria-current={rows===size ? 'true' : undefined}>{rows}</PageLink>)}</div>
  </div>
}

/** The pager under every list. */
export function Pagination({label,page,total=0,size,loading,href,sizeHref,className,linkComponent:PageLink=PendingLink}:{
  label:string;page:number;size:number;total?:number;loading?:boolean;href:(page:number)=>string;className?:string
  /** Adds the rows-per-page choice. Its links start again at the first page. */
  sizeHref?:(size:number)=>string
  linkComponent?:PageLink
}) {
  if (!total && !loading) return null
  const last=Math.max(1,Math.ceil(total/size))
  const current=Math.min(page,last)
  const count=(value:number)=>value.toLocaleString('en-GB')
  const step=(name:string,to:number,open:boolean,icon:ReactNode,after=false)=>{
    const look={className:buttonVariants({variant:'outline',size:'lg'}),children:<>{!after && icon}<span>{name}</span>{after && icon}</>}
    return open ? <PageLink prefetch={false} data-keep={name} href={href(to)} {...look}/> : <span aria-disabled="true" {...look}/>
  }
  return <nav className={className ? 'pagination '+className : 'pagination'} aria-label={label}>
    <div className="pagination-bar">
      <span className="pagination-position">{loading ? <Skeleton className="h-4 w-36"/>
        : `Showing ${count((current-1)*size+1)} - ${count(Math.min(current*size,total))} of ${count(total)}`}</span>
      {last>1 && <div className="pagination-steps">
        {step('First',1,current>1,<ChevronsLeft aria-hidden="true"/>)}
        {step('Previous',current-1,current>1,<ChevronLeft aria-hidden="true"/>)}
        {step('Next',current+1,current<last,<ChevronRight aria-hidden="true"/>,true)}
        {step('Last',last,current<last,<ChevronsRight aria-hidden="true"/>,true)}
      </div>}
    </div>
    {sizeHref && (loading || total>pageSizes[0]) && <PageSizes size={size} href={sizeHref} linkComponent={PageLink}/>}
  </nav>
}
