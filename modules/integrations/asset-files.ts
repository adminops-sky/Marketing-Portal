import 'server-only'
import { serviceDatabase } from '@/lib/supabase'
import { removeWorkspaceAssetObject } from './cloudinary'
import { detectFileFormat, maxAssetBytes } from './file-format'

export async function readUpload(form: FormData) {
  const file = form.get('file')
  if (!(file instanceof File) || file.size === 0 || file.size > maxAssetBytes) return null
  const content = Buffer.from(await file.arrayBuffer())
  const format = detectFileFormat(content,file.type)
  const name = file.name.split(/[\\/]/).at(-1)?.replaceAll(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,180)
  return format && name ? { content, format, name } : null
}

export async function removeObsoleteObjects(workspace: string, knownObject?: string | null) {
  const service = serviceDatabase()
  // A committed mutation can identify its retired object even if this lookup is unavailable.
  const backlog = await service?.rpc('workspace_asset_cleanup',{wid:workspace,completed:[]})
  const ids = new Set(backlog?.data ?? [])
  if (knownObject) ids.add(knownObject)
  const removed = (await Promise.all([...ids].map(async revision => {
    try {
      await removeWorkspaceAssetObject(workspace,revision)
      return revision
    } catch {
      return null
    }
  }))).filter(id => id !== null)
  const next = removed.length ? await service?.rpc('workspace_asset_cleanup',{wid:workspace,completed:removed}) : null
  // The queue gives 12 at a time, and one deleted task can leave more.
  if (next?.data?.length && removed.length===ids.size) await removeObsoleteObjects(workspace)
  return !knownObject || removed.includes(knownObject)
}
