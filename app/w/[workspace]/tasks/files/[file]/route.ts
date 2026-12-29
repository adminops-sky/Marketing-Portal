import { openAttachedFile } from '@/modules/integrations/attached-files'
import { requireWorkspaceFeature } from '@/modules/workspace/session'

/** One file of a task. The database checks that this person may open the task. */
export async function GET(_:Request,{params}:{params:Promise<{workspace:string;file:string}>}) {
  const {workspace,file}=await params
  return openAttachedFile((await requireWorkspaceFeature(workspace,'tasks')).db,workspace,'task',file)
}
