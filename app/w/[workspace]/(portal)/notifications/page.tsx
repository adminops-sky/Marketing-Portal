import { NotificationInbox, type InboxQuery } from '@/modules/notifications/inbox-page'
import { requireWorkspace } from '@/modules/workspace/session'

export const metadata={title:'Notifications'}

export default async function WorkspaceNotifications({params,searchParams}:{params:Promise<{workspace:string}>;searchParams:Promise<InboxQuery>}) {
  const [{workspace},query]=await Promise.all([params,searchParams])
  const {workspace:{id}}=await requireWorkspace(workspace)
  return <NotificationInbox inWorkspace base={'/w/'+id+'/notifications'} query={query}/>
}
