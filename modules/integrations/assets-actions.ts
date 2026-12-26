'use server'

import { notFound, redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { eachRecord, type BulkRow } from '@/lib/bulk'
import { serviceDatabase } from '@/lib/supabase'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { taskManagers } from '@/modules/workspace/contracts'
import { cloudinaryConfig, removeWorkspaceAssetObject, uploadWorkspaceAsset } from './cloudinary'
import { detectFileFormat, maxAssetBytes } from './file-format'

const assetPath = (workspace: string) => '/w/'+workspace+'/assets'

function complete(path: string, notice: string): never {
  revalidatePath(path)
  redirect(path+'?notice='+notice)
}

async function readUpload(form: FormData) {
  const file = form.get('file')
  if (!(file instanceof File) || file.size === 0 || file.size > maxAssetBytes) return null
  const content = Buffer.from(await file.arrayBuffer())
  const format = detectFileFormat(content,file.type)
  const name = file.name.split(/[\\/]/).at(-1)?.replaceAll(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,180)
  return format && name ? { content, format, name } : null
}

async function removeObsoleteObjects(workspace: string, knownObject?: string | null) {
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
  if (removed.length) await service?.rpc('workspace_asset_cleanup',{wid:workspace,completed:removed})
  return !knownObject || removed.includes(knownObject)
}

function replaceNotice(code: string | undefined) {
  if (code === '40001' || code === 'P0002') return 'assetStale'
  if (code === 'PT429') return 'rate'
  if (code === 'PGRST202' || code === '42883') return 'migration'
  if (code === '42501') return 'permission'
  return 'upload'
}

export async function storeAsset(workspace: string, form: FormData) {
  const {db,role} = await requireWorkspaceFeature(workspace,'assets','editor')
  if (!taskManagers.includes(role)) notFound()
  const target = assetPath(workspace)
  if (!cloudinaryConfig()) redirect(target+'?notice=upload')
  const input = await readUpload(form)
  if (!input) redirect(target+'?notice=file')
  const { content, format, name } = input
  const budget = await db.rpc('take_workspace_budget',{wid:workspace,operation_name:'upload'})
  if (budget.error) redirect(target+'?notice=upload')
  if (!budget.data) redirect(target+'?notice=rate')
  const {data:asset,error} = await db.rpc('reserve_workspace_asset',{
    wid:workspace,asset_name:name,asset_format:format,asset_bytes:content.length,
  })
  if (error || !asset) redirect(target+'?notice=upload')
  try {
    await uploadWorkspaceAsset(workspace,asset,content,format)
  } catch {
    await db.rpc('finish_workspace_asset',{wid:workspace,asset,uploaded:false})
    await removeObsoleteObjects(workspace,asset)
    redirect(target+'?notice=upload')
  }
  const finished = await db.rpc('finish_workspace_asset',{wid:workspace,asset,uploaded:true})
  if (finished.error) redirect(target+'?notice=upload')
  await removeObsoleteObjects(workspace)
  complete(target,'saved')
}

export async function replaceAsset(workspace: string, asset: string, revision: string, form: FormData) {
  const {db,role} = await requireWorkspaceFeature(workspace,'assets','editor')
  if (!taskManagers.includes(role) || !z.uuid().safeParse(asset).success || !z.uuid().safeParse(revision).success) notFound()
  const target = assetPath(workspace)
  if (!cloudinaryConfig()) redirect(target+'?notice=upload')
  const input = await readUpload(form)
  if (!input) redirect(target+'?notice=file')
  const { content, format, name } = input
  const args = {wid:workspace,asset,expected_revision:revision}
  const {data:staged,error} = await db.rpc('reserve_workspace_asset_replacement',{
    ...args,asset_name:name,asset_format:format,asset_bytes:content.length,
  })
  if (error || !staged) redirect(target+'?notice='+replaceNotice(error?.code))
  const finish = {...args,staged}
  let uploaded = true
  try {
    await uploadWorkspaceAsset(workspace,staged,content,format)
  } catch {
    uploaded = false
  }
  const result = await db.rpc('finish_workspace_asset_replacement',{...finish,uploaded})
  if (uploaded && result.error) {
    // An ambiguous response may follow a commit. Only retire the object if the reservation still exists.
    const abandoned = await db.rpc('finish_workspace_asset_replacement',{...finish,uploaded:false})
    await removeObsoleteObjects(workspace,abandoned.data)
    complete(target,replaceNotice(result.error.code))
  }
  const cleaned = await removeObsoleteObjects(workspace,result.data)
  if (!uploaded) complete(target,'upload')
  complete(target,cleaned ? 'assetReplaced' : 'assetReplacedCleanup')
}

export async function deleteAsset(workspace: string, asset: string, revision: string) {
  const {db,role} = await requireWorkspaceFeature(workspace,'assets','full')
  if (!taskManagers.includes(role) || !z.uuid().safeParse(asset).success || !z.uuid().safeParse(revision).success) notFound()
  if (!cloudinaryConfig()) return 'File storage is unavailable. Try again later.'
  const {data,error} = await db.rpc('remove_workspace_asset',{wid:workspace,asset,expected_revision:revision})
  if (error || !data) {
    if (error?.code === '40001' || error?.code === 'P0002') return 'This file changed. Refresh the list and review it before deleting.'
    if (error?.code === 'PT429') return 'Too many requests. Wait a minute, then try again.'
    return 'The file could not be deleted. Try again.'
  }
  const cleaned = await removeObsoleteObjects(workspace,data)
  return complete(assetPath(workspace),cleaned ? 'assetDeleted' : 'assetDeletedCleanup')
}

export async function deleteAssets(workspace: string, rows: BulkRow[]) {
  const {db,role} = await requireWorkspaceFeature(workspace,'assets','full')
  if (!taskManagers.includes(role) || !cloudinaryConfig()) notFound()
  const result = await eachRecord(rows,async ({id,version})=>{
    const {data,error} = await db.rpc('remove_workspace_asset',{wid:workspace,asset:id,expected_revision:z.uuid().parse(version)})
    // A file that storage could not remove yet stays on the cleanup list and goes with the next deletion.
    if (data) await removeObsoleteObjects(workspace,data)
    return error?.code ?? (data ? undefined : 'P0002')
  },{'40001':'It was replaced since you opened this page. Refresh the list and review it first.'})
  revalidatePath(assetPath(workspace))
  return result
}
