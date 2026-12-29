import { openAttachedFile } from '@/modules/integrations/attached-files'
import { requireWorkspace } from '@/modules/workspace/session'

/** One file of a lead. The database checks that this person may see the lead and its contact details. */
export async function GET(_:Request,{params}:{params:Promise<{workspace:string;file:string}>}) {
  const {workspace,file}=await params
  return openAttachedFile((await requireWorkspace(workspace)).db,workspace,'lead',file)
}
