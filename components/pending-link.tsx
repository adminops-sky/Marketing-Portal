'use client'

import Link, { useLinkStatus } from 'next/link'
import type { ComponentProps } from 'react'

/** A moving line on the lower edge of what was clicked, until the answer is there. The page itself announces its result. */
export const PendingLine=({pending}:{pending:boolean})=><i aria-hidden="true" className="pending-line" data-pending={pending || undefined}/>

/** Goes inside a `Link`. */
export const LinkPending=()=><PendingLine pending={useLinkStatus().pending}/>

export const PendingLink=({children,...link}:ComponentProps<typeof Link>)=><Link {...link}>{children}<LinkPending/></Link>
