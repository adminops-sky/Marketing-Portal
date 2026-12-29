'use server'

import { addAttachedFile, removeAttachedFile } from '@/modules/integrations/attached-files'
import { requireWorkspace } from '@/modules/workspace/session'

export async function addLeadFile(wid:string,lead:string,form:FormData) {
  return addAttachedFile((await requireWorkspace(wid)).db,wid,'lead',lead,form)
}

export async function removeLeadFile(wid:string,file:string) {
  return removeAttachedFile((await requireWorkspace(wid)).db,wid,'lead',file)
}
