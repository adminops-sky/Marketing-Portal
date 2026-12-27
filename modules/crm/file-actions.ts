'use server'

import { revalidatePath } from 'next/cache'
import { cloudinaryConfig, uploadWorkspaceAsset } from '@/modules/integrations/cloudinary'
import { readUpload, removeObsoleteObjects } from '@/modules/integrations/asset-files'
import { requireWorkspace } from '@/modules/workspace/session'
import { tooMany } from './access'

const refused=(code?:string)=>code==='PT429' ? tooMany : code==='42501' ? 'You can no longer change the files of this lead. Refresh to check your access.' : 'The file could not be saved. Try again.'

export async function addLeadFile(wid:string,lead:string,form:FormData) {
  const {db}=await requireWorkspace(wid)
  if (!cloudinaryConfig()) return 'File storage is not set up yet.'
  const input=await readUpload(form)
  if (!input) return 'Choose a JPG, PNG, WebP or PDF file of up to 3 MB.'
  const {data,error}=await db.rpc('crm_file',{wid,cmd:{kind:'add',lead,name:input.name,format:input.format,bytes:input.content.length}})
  if (error || !data) return refused(error?.code)
  const stored=await uploadWorkspaceAsset(wid,data.file,input.content,input.format).then(()=>true,()=>false)
  const saved=await db.rpc('crm_file',{wid,cmd:{kind:stored ? 'done' : 'failed',file:data.file}})
  await removeObsoleteObjects(wid,stored ? null : data.file)
  if (!stored || saved.error) return refused(saved.error?.code)
  revalidatePath('/w/'+wid,'layout')
  return null
}

export async function removeLeadFile(wid:string,file:string) {
  const {db}=await requireWorkspace(wid)
  const {data,error}=await db.rpc('crm_file',{wid,cmd:{kind:'remove',file}})
  if (error || !data) return refused(error?.code)
  // Storage that does not answer now is cleared with the next file change.
  if (cloudinaryConfig()) await removeObsoleteObjects(wid,data.file)
  revalidatePath('/w/'+wid,'layout')
  return null
}
