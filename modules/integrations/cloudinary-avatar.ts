import 'server-only'
import { v2 as cloudinary } from 'cloudinary'
import { profileAvatarObjectId, type ProfileAvatarFormat } from '../workspace/profile-avatar'
import type { prepareProfilePhoto } from '../workspace/prepare-profile-photo'
import { cloudinaryConfig } from './cloudinary'

function avatarStorage() {
  const config = cloudinaryConfig()
  if (!config) throw new Error('Profile photo storage is unavailable')
  cloudinary.config({ ...config, secure: true })
  return cloudinary
}

type PhotoVariant = 'standard' | 'thumbnail'

function photoObjectId(owner: string, revision: string, variant: PhotoVariant) {
  return profileAvatarObjectId(owner, revision) + (variant === 'thumbnail' ? '/thumbnail' : '')
}

async function uploadVariant(publicId: string, bytes: Buffer, size: number) {
  const storage = avatarStorage()
  await new Promise<void>((resolve, reject) => {
    const stream = storage.uploader.upload_stream({
      public_id: publicId,
      resource_type: 'image',
      type: 'authenticated',
      overwrite: false,
      backup: false,
      allowed_formats: ['webp'],
      format: 'webp',
      timeout: 20_000,
    }, (error, result) => {
      if (error || !result || result.public_id !== publicId || result.format !== 'webp'
        || result.type !== 'authenticated' || result.width !== size || result.height !== size) {
        reject(new Error('Profile photo could not be stored'))
      } else {
        resolve()
      }
    })
    stream.on('error', () => reject(new Error('Profile photo upload interrupted')))
    stream.end(bytes)
  })
}

export async function uploadProfilePhoto(owner: string, revision: string, photo: Awaited<ReturnType<typeof prepareProfilePhoto>>) {
  const results = await Promise.allSettled([
    uploadVariant(photoObjectId(owner, revision, 'standard'), photo.standard, 320),
    uploadVariant(photoObjectId(owner, revision, 'thumbnail'), photo.thumbnail, 96),
  ])
  if (results.some(result => result.status === 'rejected')) throw new Error('Profile photo upload failed')
}

export function signedProfilePhoto(owner: string, revision: string, format: ProfileAvatarFormat = 'jpg', variant: PhotoVariant = 'standard') {
  const publicId = photoObjectId(owner, revision, format === 'jpg' ? 'standard' : variant)
  return avatarStorage().utils.private_download_url(publicId, format, {
    resource_type: 'image', type: 'authenticated', attachment: false,
    expires_at: Math.floor(Date.now() / 1_000) + 60,
  })
}

export async function deleteProfilePhoto(owner: string, revision: string) {
  const storage = avatarStorage()
  await Promise.all((['standard', 'thumbnail'] as const).map(async variant => {
    const result = await storage.uploader.destroy(photoObjectId(owner, revision, variant), {
      resource_type: 'image', type: 'authenticated', invalidate: true,
    })
    if (result?.result !== 'ok' && result?.result !== 'not found') throw new Error('Profile photo could not be removed')
  }))
}
