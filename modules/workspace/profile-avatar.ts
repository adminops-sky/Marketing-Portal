import { z } from 'zod'
import { detectFileFormat } from '../integrations/file-format.ts'

const revisionSchema = z.uuidv4()
const avatarMetadata = z.object({ avatar_revision: revisionSchema })

export type ProfileAvatarFormat = 'jpg' | 'webp'

export function profileAvatarRevision(metadata: unknown): string | null {
  const result = avatarMetadata.safeParse(metadata)
  return result.success ? result.data.avatar_revision : null
}

export function profileAvatarFormat(metadata: unknown): ProfileAvatarFormat {
  return z.object({ avatar_format: z.literal('webp') }).safeParse(metadata).success ? 'webp' : 'jpg'
}

export function profileAvatarObjectId(owner: string, revision: string) {
  return 'jupiter/profile-avatars/'+z.uuid().parse(owner)+'/'+revisionSchema.parse(revision)
}

export function avatarInputFormat(content: Uint8Array, mime: string) {
  const format = detectFileFormat(content, mime)
  return format === 'pdf' ? null : format
}
