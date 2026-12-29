import 'server-only'
import { revalidatePath } from 'next/cache'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { rateLimited } from '@/lib/http-errors'
import type { Database } from '@/lib/supabase'
import { tooMany } from '@/modules/crm/access'
import { readUpload, removeObsoleteObjects } from './asset-files'
import { cloudinaryConfig, signedAssetDownload, uploadWorkspaceAsset } from './cloudinary'

/** A file belongs to a lead or to a task. The steps are the same, and the database checks each of them. */
const steps = {lead:'crm_file',task:'task_file'} as const
type Owner = keyof typeof steps
const known=(id:string)=>z.uuid().safeParse(id).success
const refused=(of:Owner,code?:string)=>code==='PT429' ? tooMany
  : code==='42501' ? `You can no longer change the files of this ${of}. Refresh to check your access.` : 'The file could not be saved. Try again.'

export async function addAttachedFile(db:Database,wid:string,of:Owner,id:string,form:FormData) {
  if (!cloudinaryConfig()) return 'File storage is not set up yet.'
  const input=await readUpload(form)
  if (!input) return 'Choose a JPG, PNG, WebP or PDF file of up to 3 MB.'
  if (!known(id)) return refused(of)
  const file={kind:'add' as const,name:input.name,format:input.format,bytes:input.content.length}
  const {data,error}=await (of==='lead' ? db.rpc('crm_file',{wid,cmd:{...file,lead:id}}) : db.rpc('task_file',{wid,cmd:{...file,task:id}}))
  if (error || !data) return refused(of,error?.code)
  const stored=await uploadWorkspaceAsset(wid,data.file,input.content,input.format).then(()=>true,()=>false)
  const saved=await db.rpc(steps[of],{wid,cmd:{kind:stored ? 'done' : 'failed',file:data.file}})
  // 42501 here: the task was deleted during the upload, and its row with it, so nothing else knows this file.
  await removeObsoleteObjects(wid,stored && saved.error?.code!=='42501' ? null : data.file)
  if (!stored || saved.error) return refused(of,saved.error?.code)
  revalidatePath('/w/'+wid,'layout')
  return null
}

export async function removeAttachedFile(db:Database,wid:string,of:Owner,file:string) {
  if (!known(file)) return refused(of)
  const {data,error}=await db.rpc(steps[of],{wid,cmd:{kind:'remove',file}})
  if (error || !data) return refused(of,error?.code)
  // Storage that does not answer now is cleared with the next file change.
  if (cloudinaryConfig()) await removeObsoleteObjects(wid,data.file)
  revalidatePath('/w/'+wid,'layout')
  return null
}

/** Sends the browser to an address that works for two minutes. */
export async function openAttachedFile(db:Database,wid:string,of:Owner,file:string) {
  if (!known(file)) notFound()
  const {data,error}=await db.rpc(steps[of],{wid,cmd:{kind:'open',file}})
  if (error?.code==='PT429') return rateLimited()
  if (error?.code==='42501') notFound()
  const format=z.enum(['jpg','png','webp','pdf']).safeParse(data?.format)
  if (error || !data || !format.success) return new Response('Download unavailable',{status:503})
  const url=signedAssetDownload(wid,data.file,format.data)
  if (!url) return new Response('File storage is not set up',{status:503})
  return new Response(null,{status:302,headers:{Location:url,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}})
}
