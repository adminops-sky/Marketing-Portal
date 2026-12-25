'use client'

import { ConfirmAction } from '@/modules/workspace/record-controls'
import Image from 'next/image'
import { ImagePlus } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useFormStatus } from 'react-dom'
import { Button, buttonVariants } from '@/components/ui/button'
import { maxAssetBytes } from '@/modules/integrations/file-format'
import styles from './profile-photo.module.css'

const photoTypes = ['image/jpeg', 'image/png', 'image/webp']

function PhotoFields({ replacing }: { replacing: boolean }) {
  const hintId = useId()
  const input = useRef<HTMLInputElement>(null)
  const [photo, setPhoto] = useState<{ url: string; name: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { pending } = useFormStatus()
  const preview = photo?.url
  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview)
  }, [preview])

  function clearPhoto() {
    if (input.current) input.current.value = ''
    setPhoto(null)
    setError(null)
    input.current?.focus()
  }

  return <fieldset disabled={pending} className={styles.photoFields}>
    <legend className="sr-only">Select a profile photo</legend>
    <div className={styles.photoChooser}>
      <label className={buttonVariants({ variant: 'outline', size: 'lg', className: styles.photoPicker })}>
        <ImagePlus aria-hidden="true"/>
        {replacing ? 'Choose a new photo' : 'Choose a photo'}
        <input ref={input} className="sr-only" name="photo" type="file" accept={photoTypes.join(',')}
          aria-describedby={hintId} aria-invalid={Boolean(error)}
          onChange={event => {
            const selected = event.currentTarget.files?.[0]
            const valid = selected && selected.size > 0 && selected.size <= maxAssetBytes && photoTypes.includes(selected.type)
            if (selected && !valid) event.currentTarget.value = ''
            setPhoto(valid ? { url: URL.createObjectURL(selected), name: selected.name } : null)
            setError(selected && !valid ? 'Choose a JPG, PNG or WebP image no larger than 3 MB.' : null)
          }}/>
      </label>
      {replacing && !photo && <ConfirmAction name="intent" value="remove" label="Remove photo" variant="ghost" description="Remove your profile photo? Your initials will appear instead."/>}
      <small id={hintId}>JPG, PNG or WebP, up to 3 MB</small>
    </div>
    {error && <p className={styles.photoError} role="alert">{error}</p>}
    {photo && <>
      <figure className={styles.preview}>
        <div className={styles.previewFrame}>
          <Image src={photo.url} alt="" width={72} height={72} unoptimized className={styles.previewPhoto}
            onError={() => {
              if (input.current) input.current.value = ''
              setPhoto(null)
              setError('This image could not be opened. Choose a different photo.')
            }}/>
        </div>
        <figcaption><strong>Avatar preview</strong><small dir="auto">{photo.name}</small></figcaption>
      </figure>
      <div className={styles.photoActions}>
        <Button type="submit" size="lg" disabled={pending}>{pending ? 'Saving photo…' : replacing ? 'Replace photo' : 'Upload photo'}</Button>
        <Button type="button" variant="ghost" size="lg" onClick={clearPhoto}>Cancel</Button>
      </div>
    </>}
  </fieldset>
}

export function ProfilePhotoEditor({ action, replacing, available }: {
  action: (form: FormData) => Promise<void>; replacing: boolean; available: boolean
}) {
  if (!available) return <p className={styles.photoEditor} role="status">Photo storage is unavailable.</p>
  return <form action={action} className={styles.photoEditor}><PhotoFields replacing={replacing}/></form>
}
