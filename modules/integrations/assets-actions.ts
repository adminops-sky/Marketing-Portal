'use server'

import { notFound, redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { eachRecord, type BulkRow } from '@/lib/bulk'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { taskManagers } from '@/modules/workspace/contracts'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { readUpload, removeObsoleteObjects } from './asset-files'
import { cloudinaryConfig, uploadWorkspaceAsset } from './cloudinary'

/** A file of the workspace has no client. */
const clientId = z.uuid().nullable()

/** Back to the files of the client, or to the Files page. The address is made here, so nobody can send a person elsewhere. */
function complete(workspace: string, client: string | null, notice: string): never {
  revalidatePath('/w/'+workspace,'layout')
  redirect(client ? workspaceViewPath(workspace,'accounts')+'?'+new URLSearchParams({account:client,tab:'files',notice})
    : workspaceViewPath(workspace,'assets')+'?notice='+notice)
}

function failureNotice(code: string | undefined) {
  if (code === '40001' || code === 'P0002') return 'assetStale'
  if (code === 'PT429') return 'rate'
  if (code === 'PGRST202' || code === '42883') return 'migration'
  if (code === '42501') return 'permission'
  return 'upload'
}

async function prepareUpload(workspace: string, client: string | null, form: FormData) {
  if (!cloudinaryConfig()) return complete(workspace,client,'upload')
  const input = await readUpload(form)
  if (!input) return complete(workspace,client,'file')
  return input
}

export async function storeAsset(workspace: string, client: string | null, form: FormData) {
  const {db,role} = await requireWorkspaceFeature(workspace,'assets','editor')
  if (!taskManagers.includes(role) || !clientId.safeParse(client).success) notFound()
  const { content, format, name } = await prepareUpload(workspace,client,form)
  const file = {wid:workspace,asset_name:name,asset_format:format,asset_bytes:content.length}
  if (!client) {
    const budget = await db.rpc('take_workspace_budget',{wid:workspace,operation_name:'upload'})
    if (budget.error) return complete(workspace,client,'upload')
    if (!budget.data) return complete(workspace,client,'rate')
  }
  // For a client this call counts the upload limit itself.
  const {data:asset,error} = client ? await db.rpc('reserve_client_file',{...file,client}) : await db.rpc('reserve_workspace_asset',file)
  if (error || !asset) return complete(workspace,client,failureNotice(error?.code))
  try {
    await uploadWorkspaceAsset(workspace,asset,content,format)
  } catch {
    await db.rpc('finish_workspace_asset',{wid:workspace,asset,uploaded:false})
    await removeObsoleteObjects(workspace,asset)
    return complete(workspace,client,'upload')
  }
  const finished = await db.rpc('finish_workspace_asset',{wid:workspace,asset,uploaded:true})
  if (finished.error) return complete(workspace,client,'upload')
  await removeObsoleteObjects(workspace)
  complete(workspace,client,'saved')
}

export async function replaceAsset(workspace: string, client: string | null, asset: string, revision: string, form: FormData) {
  const {db,role} = await requireWorkspaceFeature(workspace,'assets','editor')
  if (!taskManagers.includes(role) || !clientId.safeParse(client).success || !z.uuid().safeParse(asset).success || !z.uuid().safeParse(revision).success) notFound()
  const { content, format, name } = await prepareUpload(workspace,client,form)
  const args = {wid:workspace,asset,expected_revision:revision}
  const {data:staged,error} = await db.rpc('reserve_workspace_asset_replacement',{
    ...args,asset_name:name,asset_format:format,asset_bytes:content.length,
  })
  if (error || !staged) return complete(workspace,client,failureNotice(error?.code))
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
    complete(workspace,client,failureNotice(result.error.code))
  }
  const cleaned = await removeObsoleteObjects(workspace,result.data)
  if (!uploaded) complete(workspace,client,'upload')
  complete(workspace,client,cleaned ? 'assetReplaced' : 'assetReplacedCleanup')
}

export async function deleteAsset(workspace: string, client: string | null, asset: string, revision: string) {
  const {db,role} = await requireWorkspaceFeature(workspace,'assets','full')
  if (!taskManagers.includes(role) || !clientId.safeParse(client).success || !z.uuid().safeParse(asset).success || !z.uuid().safeParse(revision).success) notFound()
  if (!cloudinaryConfig()) return 'File storage is unavailable. Try again later.'
  const {data,error} = await db.rpc('remove_workspace_asset',{wid:workspace,asset,expected_revision:revision})
  if (error || !data) {
    if (error?.code === '40001' || error?.code === 'P0002') return 'This file changed. Refresh the list and review it before deleting.'
    if (error?.code === 'PT429') return 'Too many requests. Wait a minute, then try again.'
    return 'The file could not be deleted. Try again.'
  }
  const cleaned = await removeObsoleteObjects(workspace,data)
  return complete(workspace,client,cleaned ? 'assetDeleted' : 'assetDeletedCleanup')
}

export async function deleteAssets(workspace: string, rows: BulkRow[]) {
  const {db,role} = await requireWorkspaceFeature(workspace,'assets','full')
  if (!taskManagers.includes(role) || !cloudinaryConfig()) notFound()
  const result = await eachRecord(rows,async ({id,version})=>{
    const {data,error} = await db.rpc('remove_workspace_asset',{wid:workspace,asset:id,expected_revision:z.uuid().parse(version)})
    // A file that storage could not remove yet stays on the cleanup list and goes with the next deletion.
    if (data) await removeObsoleteObjects(workspace,data)
    return error ?? (data ? null : {code:'P0002'})
  },{'40001':'It was replaced since you opened this page. Refresh the list and review it first.'})
  revalidatePath('/w/'+workspace,'layout')
  return result
}
