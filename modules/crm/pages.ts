import { crmDestination, type Viewer } from './roles.ts'

export const crmViews = {
  crmAssistant: { path:'crm/assistant', label:'AI assistant', description:'Review suggestions and supporting records before taking action.' },
  crmAiSettings: { path:'crm/ai-settings', label:'AI settings', description:'Choose which tools, data and spending limits apply to this workspace.' },
  crmToday: { path: 'crm/today', label: 'Today', description: 'Call the late ones first, then the new leads that wait.' },
  crmOverview: { path: 'crm/overview', label: 'Sales overview', description: 'Every lead as it stands now, by phase, person and source.' },
  crmLeads: { path: 'crm/leads', label: 'Leads', description: 'Find accessible inquiries and update their progress.' },
  crmCustomers: { path: 'crm/customers', label: 'Customers', description: 'Review customer history and open previous inquiries.' },
  crmDeals: { path: 'crm/deals', label: 'Deals', description: 'Every deal with its stage, amount and expected close. A lead can have several.' },
  crmCalendar: { path: 'crm/calendar', label: 'Calendar', description: 'Contact deadlines, follow-ups and meetings in workspace time.' },
  crmTargets: { path: 'crm/targets', label: 'Targets', description: 'Weekly, monthly and quarterly numbers for people and teams, and how far they are.' },
  crmReports: { path: 'crm/reports', label: 'Report', description: 'Leads, speed, work, deals, campaigns and targets for one period, next to the period before.' },
  crmSocial: { path:'crm/social', label:'Social sources', description:'Choose which connected accounts send inquiries to this workspace.' },
  crmNeedsReview: { path:'crm/needs-review', label:'Needs review', description:'Everything that waits for a decision, longest wait first.' },
  crmWhatsapp: { path:'crm/whatsapp', label:'WhatsApp tracking', description:'Choose how agents record outcomes while conversations stay on their devices.' },
  crmImports: { path: 'crm/imports', label: 'Import leads', description: 'Map a file, check the preview and confirm the import.' },
  crmBatches: { path: 'crm/batches', label: 'Import history', description: 'Reconcile batch totals, fix invalid records and activate follow-ups.' },
  crmRouting: { path: 'crm/routing', label: 'Lead assignment', description: 'Choose which team gets a new lead, and what happens when nobody calls.' },
  crmSources: { path: 'crm/sources', label: 'Lead sources', description: 'Manage verified website forms and webhook senders for this workspace.' },
  crmMatching: { path: 'crm/matching', label: 'Duplicate rules', description: 'Choose when a repeat inquiry joins an open lead by itself.' },
  crmTeams: { path: 'crm/teams', label: 'Teams', description: 'Group people into teams, and put a team under another one. Managers see every team below theirs.' },
  crmAccess: { path: 'crm/access', label: 'CRM access', description: 'Give each person a CRM role and their teams.' },
  crmRoles: { path: 'crm/roles', label: 'CRM roles', description: 'Choose which records and actions each role can access.' },
  crmFields: { path: 'crm/fields', label: 'Profile fields', description: 'Customize lead and customer information and who can edit it.' },
  crmPipelines: { path: 'crm/pipeline-settings', label: 'Pipeline settings', description: 'Define stages, entry rules and qualification criteria.' },
  crmCalls: { path: 'crm/call-settings', label: 'Call settings', description: 'Set contact deadlines and required details for each call outcome.' },
  crmAutomation: { path:'crm/automation', label:'Follow-up automation', description:'Preview retries, manager reviews and reassignments for unreachable leads.' },
  crmFeedback: { path: 'crm/meeting-feedback', label: 'Meeting feedback', description: 'Choose the questions agents must answer after each meeting.' },
  crmHistory: { path: 'crm/history', label: 'Change history', description: 'Review every change to CRM access and settings, and every hidden phone number people opened. Times are in Cairo time.' },
} as const

export type CrmPage = keyof typeof crmViews
export const crmSalesPages = ['crmOverview','crmToday','crmLeads','crmCustomers','crmDeals','crmCalendar','crmTargets','crmReports','crmAssistant'] as const
/** Pages that belong together: one entry in the menu, and a row of tabs on each of them. */
const crmTabs = [
  { label: 'Import', pages: ['crmImports','crmBatches'] },
  { label: 'Channels', pages: ['crmSources','crmSocial','crmWhatsapp'] },
  { label: 'Rules', pages: ['crmRouting','crmMatching','crmFields','crmPipelines','crmCalls','crmFeedback','crmAutomation','crmAiSettings'] },
  { label: 'People and roles', pages: ['crmTeams','crmAccess','crmRoles','crmHistory'] },
] as const satisfies readonly { label: string; pages: readonly CrmPage[] }[]
export const crmManagePages = ['crmNeedsReview', ...crmTabs.flatMap(tabs => tabs.pages)] as const
export type SalesPage = Exclude<typeof crmSalesPages[number],'crmAssistant'|'crmTargets'|'crmOverview'>

export function isCrmPage(view: string): view is CrmPage {
  return Object.hasOwn(crmViews, view)
}

/** The tabs beside a page, as far as this person may open them. */
export function crmTabsOf(view: string, open: readonly string[]) {
  const tabs = crmTabs.find(({ pages }) => pages.some(page => page === view))
  return tabs && { label: tabs.label, pages: tabs.pages.filter(page => open.includes(page)) }
}

/** Deleting leads, and finding and restoring the deleted ones. The database checks each lead again. */
export const canRecycle = (viewer: Viewer) => !!viewer.recycle || viewer.permissions.includes('delete')

export function pagesFor(viewer: Viewer | null): CrmPage[] {
  if (!viewer || !crmDestination(viewer)) return []
  const can = (permission: string) => viewer.permissions.includes(permission)
  return [...crmSalesPages, ...crmManagePages].filter(page => {
    switch (page) {
      // A role without leads reads the same pages as totals.
      case 'crmToday': case 'crmTargets': return viewer.scope !== 'none' || can('reports')
      // Totals over other people's leads, for someone who may read the report about them.
      case 'crmOverview': return ['team','workspace'].includes(viewer.scope) && can('reports')
      case 'crmDeals': return viewer.scope !== 'none' && (can('revenue') || can('edit'))
      case 'crmLeads': return viewer.scope!=='none' || !!viewer.recycle
      case 'crmCustomers': return viewer.scope !== 'none' && can('contacts')
      case 'crmNeedsReview': return !!viewer.administrator || (can('approve') && can('assign') && ['team','workspace'].includes(viewer.scope))
      case 'crmAutomation': case 'crmRouting': return can('settings')
      case 'crmSocial': case 'crmWhatsapp': case 'crmImports': case 'crmBatches': case 'crmSources': case 'crmMatching':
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
