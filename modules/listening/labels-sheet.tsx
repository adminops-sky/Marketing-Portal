'use client'

import { useRouter } from 'next/navigation'
import { useOptimistic, useTransition, type ReactNode } from 'react'
import { Tags } from 'lucide-react'
import { DetailSheet } from '@/modules/workspace/detail-sheet'

/** The address says whether it is open, so its contents are only read when someone asks for them. */
export function LabelsSheet({open,openHref,closeHref,loading,children}:{open:boolean;openHref:string;closeHref:string;loading:ReactNode;children:ReactNode}) {
  const router = useRouter()
  const [shown,show] = useOptimistic(open)
  const [,visit] = useTransition()
  return <DetailSheet title="Topics and labels" description="The words signals and competitor posts are sorted by, for everyone in this workspace."
    label={<><Tags aria-hidden="true"/>Topics and labels</>} open={shown}
    onOpenChange={next=>visit(()=>{ show(next);router.replace(next ? openHref : closeHref,{scroll:false}) })}>
    {open ? children : loading}
  </DetailSheet>
}
