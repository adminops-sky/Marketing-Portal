'use client'

import Image from 'next/image'
import { useState } from 'react'

export function ProfileAvatar({ revision, photoUrl, initial, size = 64 }: {
  revision?: string | null
  photoUrl?: string
  initial: string
  size?: number
}) {
  const [failed, setFailed] = useState<string | null>(null)
  const src = photoUrl ?? (revision ? '/api/me/avatar?v='+encodeURIComponent(revision) : null)
  return <span aria-hidden="true" style={{
    width: size, height: size, display: 'inline-grid', placeItems: 'center', overflow: 'hidden',
    borderRadius: '50%', background: 'var(--tint)', color: 'var(--text)', fontWeight: 700,
    fontSize: size >= 64 ? size * .38 : undefined, flexShrink: 0,
  }}>
    {src && failed !== src
      ? <Image src={src} alt="" width={size} height={size}
          unoptimized referrerPolicy="no-referrer" style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          onError={() => setFailed(src)}/>
      : initial.slice(0,1).toUpperCase()}
  </span>
}
