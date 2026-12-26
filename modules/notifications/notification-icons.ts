import { AudioLines, Bell, BriefcaseBusiness, CalendarClock, ClipboardCheck, Contact, FileText, FolderKanban, Megaphone, Plug, UserCheck, UsersRound, type LucideIcon } from 'lucide-react'
import type { NotificationEvent, notificationGroups } from './contracts'

export const areaIcons:Partial<Record<NotificationEvent['area'],LucideIcon>> = {
  task:ClipboardCheck,crm:Contact,time:CalendarClock,account:UserCheck,invitation:UserCheck,staff:UserCheck,
  file:FileText,project:FolderKanban,campaign:Megaphone,client:BriefcaseBusiness,integration:Plug,
  source:AudioLines,signal:AudioLines,collection:AudioLines,report:FileText,report_draft:FileText,
}
export const groupIcons:Record<keyof typeof notificationGroups,LucideIcon> = {
  work:ClipboardCheck,leads:Contact,insights:AudioLines,people:UsersRound,connections:Plug,
}
export const defaultIcon=Bell
