import { NotificationInbox, type InboxQuery } from '@/modules/notifications/inbox-page'

export const metadata={title:'Notifications'}

export default async function Notifications({searchParams}:{searchParams:Promise<InboxQuery>}) {
  return <NotificationInbox base="/notifications" query={await searchParams}/>
}
