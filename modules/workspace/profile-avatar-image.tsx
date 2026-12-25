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
  const photo = src && failed !== src ? src : null
  return <span aria-hidden="true" className={styles.avatar}
    data-initial={photo ? undefined : initial.slice(0,1).toUpperCase()}
    style={{inlineSize:size,blockSize:size,fontSize:size>=64 ? size*.38 : undefined}}>
    {photo && <Image src={photo} alt="" width={size} height={size}
      unoptimized referrerPolicy="no-referrer"
      onError={() => setFailed(photo)}/>}
  </span>
}
