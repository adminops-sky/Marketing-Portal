'use client'

import Image from 'next/image'
import { useState } from 'react'
import styles from './profile-photo.module.css'

export function ProfileAvatar({ revision, photoUrl, initial, size = 64 }: {
  revision?: string | null
  photoUrl?: string
  initial: string
  size?: number
}) {
  const [failed, setFailed] = useState<string | null>(null)
  const src = photoUrl ?? (revision ? '/api/me/avatar?v='+encodeURIComponent(revision) : null)
  return <span aria-hidden="true" className={styles.avatar}
    style={{inlineSize:size,blockSize:size,fontSize:size>=64 ? size*.38 : undefined}}>
    {src && failed !== src
      ? <Image src={src} alt="" width={size} height={size}
          unoptimized referrerPolicy="no-referrer"
          onError={() => setFailed(src)}/>
      : initial.slice(0,1).toUpperCase()}
  </span>
}
