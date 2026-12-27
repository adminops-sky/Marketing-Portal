import { crmDestination, type Viewer } from './roles.ts'

export const crmViews = {
  crmTeamToday: { path: 'crm/team-today', label: 'Team Today', description: 'Review team deadlines, unassigned inquiries and qualification requests.' },
  crmAssistant: { path:'crm/assistant', label:'AI assistant', description:'Review suggestions and supporting records before taking action.' },
  crmAiSettings: { path:'crm/ai-settings', label:'AI settings', description:'Choose which tools, data and spending limits apply to this workspace.' },
  crmToday: { path: 'crm/today', label: 'Today', description: 'Prioritize first contact, follow-ups and meetings assigned to you.' },
  crmLeads: { path: 'crm/leads', label: 'Leads', description: 'Find accessible inquiries and update their progress.' },
  crmDeleted: { path:'crm/deleted', label:'Deleted leads', description:'Review removed inquiries and restore them with their original history.' },
  crmCustomers: { path: 'crm/customers', label: 'Customers', description: 'Review customer history and open previous inquiries.' },
  crmPipeline: { path: 'crm/pipeline', label: 'Pipeline', description: 'Track open inquiries by stage and move deals forward.' },
  crmDeals: { path: 'crm/deals', label: 'Deals', description: 'Review open deal values, expected closing dates and won or lost outcomes.' },
  crmCalendar: { path: 'crm/calendar', label: 'Calendar', description: 'Review contact deadlines, follow-ups and meetings in workspace time.' },
  crmFollowUps: { path: 'crm/follow-ups', label: 'Follow-ups', description: 'Open a lead to complete or reschedule the next contact.' },
  crmMeetings: { path: 'crm/meetings', label: 'Meetings', description: 'Track scheduled meetings and record feedback after attendance.' },
  crmTargets: { path: 'crm/targets', label: 'Targets', description: 'Set monthly numbers for people and groups, and follow their progress.' },
  crmReports: { path: 'crm/reports', label: 'Sales reports', description: 'Compare inquiries, qualification and wins by period, source, agent or stage.' },
  crmSocial: { path:'crm/social', label:'Social sources', description:'Choose which connected accounts send inquiries to this workspace.' },
  crmReview: { path:'crm/review', label:'Capture review', description:'Check incoming inquiries before creating leads or sending them for duplicate review.' },
  crmWhatsapp: { path:'crm/whatsapp', label:'WhatsApp tracking', description:'Choose how agents record outcomes while conversations stay on their devices.' },
  crmAlerts: { path:'crm/alerts', label:'Staff alerts', description:'Choose how to receive reminders and assignment updates.' },
  crmApprovals: { path: 'crm/approvals', label: 'Needs approval', description: 'Review assignment conflicts, transfers and upcoming commitments.' },
  crmDuplicates: { path: 'crm/duplicates', label: 'Duplicate review', description: 'Compare incoming records with existing inquiries before linking them.' },
  crmImports: { path: 'crm/imports', label: 'Import leads', description: 'Map a file or read-only connection, check the preview and confirm the import.' },
  crmBatches: { path: 'crm/batches', label: 'Import history', description: 'Reconcile batch totals, fix invalid records and activate follow-ups.' },
  crmRouting: { path: 'crm/routing', label: 'Lead assignment', description: 'Set routing rules, fallback teams, approval hours and backup managers.' },
  crmSources: { path: 'crm/sources', label: 'Lead sources', description: 'Manage verified website forms and webhook senders for this workspace.' },
  crmMatching: { path: 'crm/matching', label: 'Duplicate rules', description: 'Choose which inquiries to suggest when reviewing a repeat contact.' },
  crmTeams: { path: 'crm/teams', label: 'Teams', description: 'Group people into teams, and put a team under another one. Managers see every team below theirs.' },
  crmAccess: { path: 'crm/access', label: 'CRM access', description: 'Give each person a CRM role and their teams.' },
  crmRoles: { path: 'crm/roles', label: 'CRM roles', description: 'Choose which records and actions each role can access.' },
  crmFields: { path: 'crm/fields', label: 'Profile fields', description: 'Customize lead and customer information and who can edit it.' },
  crmPipelines: { path: 'crm/pipeline-settings', label: 'Pipeline settings', description: 'Define stages, entry rules and qualification criteria.' },
  crmCalls: { path: 'crm/call-settings', label: 'Call settings', description: 'Set contact deadlines and required details for each call outcome.' },
  crmAutomation: { path:'crm/automation', label:'Follow-up automation', description:'Preview retries, manager reviews and reassignments for unreachable leads.' },
  crmFeedback: { path: 'crm/meeting-feedback', label: 'Meeting feedback', description: 'Choose the questions agents must answer after each meeting.' },
  crmHistory: { path: 'crm/history', label: 'Change history', description: 'Review the latest 100 changes to CRM access and settings, and every hidden phone number people opened. Times are in UTC.' },
} as const

export type CrmPage = keyof typeof crmViews
export const crmSalesPages = ['crmTeamToday','crmToday','crmLeads','crmCustomers','crmPipeline','crmDeals','crmCalendar','crmFollowUps','crmMeetings','crmTargets','crmReports','crmAssistant'] as const
export const crmIntakePages = ['crmReview','crmApprovals','crmDuplicates','crmImports','crmBatches'] as const
export const crmChannelPages = ['crmSources','crmSocial','crmWhatsapp','crmAlerts'] as const
export const crmWorkflowPages = ['crmRouting','crmMatching','crmFields','crmPipelines','crmCalls','crmFeedback','crmAutomation','crmAiSettings'] as const
export const crmSettingsPages = ['crmTeams','crmAccess','crmRoles','crmHistory','crmDeleted'] as const
export type SalesPage = Exclude<typeof crmSalesPages[number],'crmAssistant'|'crmTargets'>

export function isCrmPage(view: string): view is CrmPage {
  return Object.hasOwn(crmViews, view)
}

// First permitted page is the destination for old /crm links.
export function pagesFor(viewer: Viewer | null): CrmPage[] {
  if (!viewer || !crmDestination(viewer)) return []
  const can = (permission: string) => viewer.permissions.includes(permission)
  return [...crmSalesPages, ...crmIntakePages, ...crmSettingsPages, ...crmWorkflowPages, ...crmChannelPages].filter(page => {
    switch (page) {
      case 'crmTeamToday': return viewer.scope === 'team' || viewer.scope === 'workspace'
      case 'crmDeals': return viewer.scope !== 'none' && (can('revenue') || can('edit'))
      case 'crmDeleted': return !!viewer.recycle || can('delete')
      case 'crmLeads': return viewer.scope!=='none' || !!viewer.recycle
      case 'crmCustomers': return viewer.scope !== 'none' && can('contacts')
      case 'crmApprovals': return can('approve') && can('assign') && ['team','workspace'].includes(viewer.scope)
      case 'crmAutomation': case 'crmRouting': return can('settings')
      case 'crmAlerts': return true
      case 'crmReview': case 'crmSocial': case 'crmWhatsapp':
      case 'crmDuplicates': case 'crmImports': case 'crmBatches': case 'crmSources': case 'crmMatching':
        return !!viewer.administrator
      case 'crmAssistant': return can('ai')
      case 'crmAiSettings': return can('ai_budget')
      case 'crmReports': return can('reports')
      case 'crmTeams': case 'crmAccess': case 'crmRoles': case 'crmHistory': return can('roles')
      case 'crmFields': return can('fields_manage')
      case 'crmPipelines': case 'crmCalls': case 'crmFeedback': return can('settings')
      default: return viewer.scope !== 'none'
    }
  })
}
