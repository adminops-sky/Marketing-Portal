import type { Settings as CrmSettings, Viewer as CrmViewer, Change as CrmChange } from '../modules/crm/roles'
import type { CollectionFunctions, NullableArgument } from './database-shared'
import type { Database, Json } from './database.types'

type Functions = Database['public']['Functions']
type ClassifierProvider = 'gemini' | 'openai' | 'anthropic'
type GoogleMappingRow = {
  id:string; workspace_id:string; client_id:string; source:string; resource_id:string; resource_name:string;
  manager_id:string|null; timezone:string|null; currency:string|null; history_days:number; refresh_hours:number;
  priorities:string; sync_enabled:boolean; status:string; last_success_at:string|null; last_error_code:string|null; last_request_id:string|null
}
type StaffInvitationLifecycle = {
  workspace_id:string;workspace_name:string;email:string;display_name:string;member_role:string;department_code:string|null;
  status:string;updated_at:string;expires_at:string;reports_to:string|null;supervisor_name:string|null;can_cancel:boolean;
  inviter_name:string;invitation_id?:string
}
/** Who is there now. Somebody missing in `people` is offline, and `since` holds only the people this viewer may follow. */
type PresenceNow = {
  people:Record<string,'active'|'away'|'busy'|'meeting'>; since:Record<string,string>
  mine:{chosen:'busy'|'meeting'|null;until:string|null}|null
}

/** What hangs on one task. */
export type TaskThread = {
  writes:boolean; manages:boolean
  comments:{id:string;text:string;at:string;by:string;mine:boolean}[]
  files:{id:string;name:string;bytes:number;at:string;by:string;mine:boolean}[]
}

export type ApplicationDatabase = Omit<Database, 'public'> & {
  public: Omit<Database['public'], 'Functions' | 'Tables'> & {
    Tables: Omit<Database['public']['Tables'], 'campaigns' | 'projects' | 'signals' | 'sources' | 'sync_runs' | 'tasks' | 'workspace_members' | 'workspace_assets'> & {
      portal_notification_wakeups: { Row:{viewer:string;changed_at:string}; Insert:never; Update:never; Relationships:[] }
      crm_lead_records: { Row:{workspace_id:string;id:string;number:number;deleted_at:string|null}; Insert:never; Update:never; Relationships:[] }
      crm_leads: { Row:{workspace_id:string;id:string;source:string;interest:string|null;received_at:string;
        owner_id:string|null;team:string;pending:boolean;released:boolean}; Insert:never; Update:never; Relationships:[] }
      crm_workspace_access: { Row:{workspace_id:string;user_id:string;role_code:string}; Insert:never; Update:never; Relationships:[] }
      google_report_settings: { Row:{workspace_id:string;enabled:boolean}; Insert:never; Update:never; Relationships:[] }
      google_report_mappings: { Row:GoogleMappingRow; Insert:never; Update:never; Relationships:[] }
      // A business search has no source and no project.
      sync_runs: Omit<Database['public']['Tables']['sync_runs'], 'Row'> & {
        Row: Omit<Database['public']['Tables']['sync_runs']['Row'], 'source_id' | 'project_id'> & { source_id:string|null; project_id:string|null; approval_triggered: boolean; hidden_at:string|null }
      }
      sources: Database['public']['Tables']['sources'] & {
        Row: Database['public']['Tables']['sources']['Row'] & {
          schedule_mode: 'interval' | 'daily' | 'once' | null
          schedule_minutes: number | null
          schedule_local_time: string | null
        }
      }
      workspace_assets: Database['public']['Tables']['workspace_assets'] & {
        Row: Database['public']['Tables']['workspace_assets']['Row'] & { object_revision: string | null; client_id: string | null }
      }
      projects: Database['public']['Tables']['projects'] & {
        Row: Database['public']['Tables']['projects']['Row'] & { client_id: string | null }
        Insert: Database['public']['Tables']['projects']['Insert'] & { client_id?: string | null }
      }
      tasks: Database['public']['Tables']['tasks'] & {
        Row: Database['public']['Tables']['tasks']['Row'] & { lead_id: string | null; deal_id: string | null; due_time: string | null }
        Insert: Database['public']['Tables']['tasks']['Insert'] & { lead_id?: string | null; deal_id?: string | null; due_time?: string | null }
      }
      workspace_members: Database['public']['Tables']['workspace_members'] & {
        Row: Database['public']['Tables']['workspace_members']['Row'] & { access_level: 'view' | 'editor' | 'full' }
      }
      campaigns: Database['public']['Tables']['campaigns'] & {
        Row: Database['public']['Tables']['campaigns']['Row'] & { meta_campaign_id:string|null; ai_category:string|null; ai_category_provider:ClassifierProvider|null }
      }
      signals: Database['public']['Tables']['signals'] & {
        Row: Database['public']['Tables']['signals']['Row'] & { ai_post_category:string|null; ai_category_provider:ClassifierProvider|null; priority_score:number; alerted_at:string|null }
      }
    }
    Functions: Omit<Functions, keyof CollectionFunctions | 'listening_flags' | 'record_time' | 'timer_command' | 'save_workspace_credential'
      | 'read_agent_workspace' | 'assign_workspace_task' | 'set_member_department' | 'log_cairo_time'
      | 'start_time_entry' | 'review_time_entry' | 'save_time_account' | 'start_account_time_entry'
      | 'log_account_cairo_time' | 'time_insights'
      | 'set_collection_monthly_quota' | 'set_source_time_account' | 'update_staff_access' | 'create_staff_email_invite' | 'review_source' | 'workspace_feature_access'>
      & CollectionFunctions & import('./portal-admin-types').PortalAdminFunctions & import('./access-contracts').AccessFunctions & import('../modules/meta/social-contracts').SocialFunctions & {
      process_crm_automation: {Args:Record<never,never>;Returns:number}
      crm_automation: {Args:{wid:string;cmd:Record<string,unknown>};Returns:import('../modules/crm/automation-form').AutomationState}
      crm_export_leads: {Args:{wid:string;ids:string[]};Returns:import('../modules/crm/report-data').ExportRow[]}
      crm_meta_status: {Args:{wid:string}; Returns:import('../modules/crm/meta-types').MetaStatus}
      crm_meta_manage: {Args:{wid:string;actor:string;cmd:Record<string,unknown>};Returns:boolean}
      crm_channel_bindings:{Args:{accounts:string[];verifier:string|null};Returns:import('../modules/crm/meta-types').ChannelBinding[]}
      crm_meta_bindings: {Args:{accounts:string[]};Returns:import('../modules/crm/meta-types').StoredPage[]}
      claim_crm_form_retries: {Args:Record<never,never>;Returns:{wid:string;channel:string;account:string;input:Record<string,string>}[]}
      claim_crm_conversion: {Args:Record<never,never>;Returns:import('../modules/crm/meta-types').ConversionJob|null}
      complete_crm_conversion: {Args:{job:string;lease:string;result:string};Returns:boolean}
      crm_report: {Args:{wid:string;filter:import('../modules/crm/filters').Filter;download:boolean};Returns:import('../modules/crm/report-data').ReportData}
      crm_targets: {Args:{wid:string;cmd:Record<string,unknown>};Returns:import('../modules/crm/targets').TargetData}
      process_crm_deadlines: {Args:Record<never,never>;Returns:number}
      crm_social: { Args:{wid:string;cmd:Record<string,unknown>}; Returns:import('../modules/crm/social-types').SocialData }
      crm_social_receive: { Args:{wid:string;kind:string;acct:string;payload:Record<string,unknown>};Returns:{status:string} }
      crm_wa: { Args:{wid:string;cmd:Record<string,unknown>}; Returns:import('../modules/crm/whatsapp-settings').WhatsAppData }
      crm_wa_event: { Args:{wid:string;number_id:string;payload:Record<string,unknown>};Returns:{status:string} }
      crm_intake: { Args:{wid:string;cmd:Record<string,unknown>}; Returns:import('../modules/crm/intake-types').IntakeData | import('../modules/crm/intake-types').IntakeResult }
      crm_receive: { Args:{secret:string;payload:Record<string,unknown>}; Returns:{status:string} }
      crm_recycle: { Args:{wid:string;cmd:Record<string,unknown>}; Returns:import('../modules/crm/recycle').RecoveryPage | {id:string} }
      crm_phone: { Args:{wid:string;kind:'lead'|'review'|'form';record:string}; Returns:string }
      crm_file: { Args:{wid:string;cmd:{kind:'add';lead:string;name:string;format:string;bytes:number}|{kind:'done'|'failed'|'open'|'remove';file:string}}; Returns:{file:string;format?:string} }
      crm_change_log: { Args:{wid:string;page_index:number;page_size:number}; Returns:import('../modules/crm/roles').ChangeLog }
      crm_phone_log: { Args:{wid:string;page_index:number;page_size:number}; Returns:import('../modules/crm/roles').PhoneLog }
      crm_context: { Args:{wid:string}; Returns:CrmViewer | null }
      crm_settings: { Args:{wid:string}; Returns:CrmSettings }
      crm_update: { Args:{wid:string;expected:string;change:CrmChange}; Returns:undefined }
      crm_ai: {Args:{wid:string;cmd:Record<string,unknown>};Returns:import('../modules/crm/assistant').Settings | import('../modules/crm/assistant').Run | {run:string}}
      crm_workflow_options: { Args:{wid:string}; Returns:Pick<import('../modules/crm/journey').Desk,'config'|'roles'> }
      crm_find: { Args:{wid:string;section:string;filter:import('../modules/crm/filters').Filter;page_index:number}; Returns:import('../modules/crm/journey').Desk }
      crm_saved: { Args:{wid:string;cmd:Record<string,unknown>}; Returns:undefined }
      crm_command: { Args:{wid:string;token:string;cmd:import('../modules/crm/journey').Command}; Returns:{id?:string;joined?:boolean} }
      crm_commands: { Args:{wid:string;cmds:import('../modules/crm/journey').Command[]}; Returns:{n:number;code:string;message:string}[] }
      crm_record: { Args:{wid:string;lead:string;purpose:'read'}; Returns:import('../modules/crm/journey').Lead | null }
      pending_account_workspace_options: { Args:{requested_members:string[]}; Returns:{member_id:string;workspace_id:string;workspace_name:string}[] }
      approve_workspace_account: { Args:{wid:string;member:string}; Returns:undefined }
      portal_search_page: { Args:{wid:string;query_text:string;search_kind:string;result_limit:number;
        after_rank:number|null;after_title:string|null;after_kind:string|null;after_id:string|null};
        Returns:{entity_kind:'task'|'project'|'client';entity_id:string;title:string;match_rank:number}[] }
      personal_dashboard_totals: { Args:{wid:string;show_listening:boolean;show_projects:boolean}; Returns:{
        projects:number|null;sources:number|null;signals?:number;negative?:number;review_queue?:number
      }|null }
      can_delete_workspace: { Args:{wid:string}; Returns:boolean }
      portal_shell_context: { Args:{wid:string}; Returns:{
        workspaces:{id:string;name:string}[]; custom_role:string|null; demo:boolean; can_create:boolean; can_delete?:boolean; presence?:boolean
      }|null }
      presence_beat: { Args:{wid:string;idle:number}; Returns:PresenceNow|null }
      choose_presence: { Args:{wid:string;choice:'busy'|'meeting'|null}; Returns:PresenceNow|null }
      set_workspace_presence: { Args:{wid:string;turned_on:boolean}; Returns:undefined }
      portal_workspace_context: { Args:{wid:string}; Returns:{
        workspace:{id:string;name:string}; platform:boolean; display_name:string|null
        membership:{role:string;department_code:string|null}|null
        features:{feature:string;allowed:boolean;access_level:'view'|'editor'|'full'}[]
        roles:{role_code:string;name:string;archived:boolean}[]
      }|null }
      portal_search_entities: { Args:{wid:string;query_text:string;search_kind:string;result_limit:number;result_offset:number};
        Returns:{entity_kind:string;entity_id:string;title:string}[] }
      time_log_duration: { Args:{wid:string;period_code:string;scope_code:string;kind_filter:string;status_filter:string;
        page_number:number;min_seconds:number|null;max_seconds:number|null;exclusive_max:boolean;page_size?:number;sort_by?:string}; Returns:Json }
      tasks_with_logged_time: { Args:{wid:string;department:string|null;person:string|null;task:string|null;period_code:string;
        status_filter:string;min_seconds:number|null;max_seconds:number|null;exclusive_max:boolean};
        /** `risk`: 4 late, 3 due today or tomorrow and not started, 2 due within three days and not started, 1 a full day, 0 none. */
        Returns:(Database['public']['Tables']['tasks']['Row'] & {lead_id:string|null;due_time:string|null;review_rating:number|null;review_note:string|null;reviewed_at:string|null;logged_seconds:number|null;risk:number})[] }
      task_time_duration: { Args:{wid:string;period_code:string;scope_code:string;status_filter:string;page_number:number;
        min_seconds:number|null;max_seconds:number|null;exclusive_max:boolean;page_size?:number;sort_by?:string}; Returns:Json }
      enqueue_staff_invitation_delivery: { Args:{wid:string;invite_code:string;sealed:string}; Returns:boolean }
      claim_staff_invitation_deliveries: { Args:Record<never,never>; Returns:{
        id:string;lease:string;recipient:string;sealed:string;digest:string;attempts:number
      }[] }
      complete_staff_invitation_delivery: { Args:{job:string;claim:string;result:string;delay_seconds:number|null}; Returns:boolean }
      reserve_staff_invitation_delivery: { Args:{wid:string;invite_code:string}; Returns:{delivery_id:string;recipient:string}[] }
      finish_staff_invitation_delivery: { Args:{delivery:string;result:string}; Returns:undefined }
      platform_pending_invitations: { Args:{wid:string|null;stage:string;search_text:string;page_number:number;page_size?:number}; Returns:{
        invitation_id:string; workspace_id:string; workspace_name:string; email:string; member_role:string
        invited_at:string|null; expires_at:string; onboarding:string; delivery:string; can_resend:boolean; total:number
      }[] }
      cancel_pending_invitations: { Args:{requested:{wid:string;target:string;expiry:string}[]}; Returns:number }
      manage_pending_invitation: { Args:{wid:string;target:string;expected_expiry:string;operation:'cancel'|'resend'}; Returns:string }
      rotate_staff_setup_invitation: { Args:{wid:string;target:string}; Returns:string }
      command_center_period_analytics: { Args: { wid:string; period_unit:string; anchor_day:string }; Returns:Json }
      dashboard_listening_activity: { Args:{wid:string;from_day:string;to_day:string}; Returns:Json }
      command_center_range_analytics: { Args: { wid:string; from_day:string; to_day:string }; Returns:Json }
      command_center_search_tasks: { Args:{wid:string;person:string|null;stage:string;page_number:number;from_day:string;to_day:string;
        min_seconds:number|null;max_seconds:number|null;exclusive_max:boolean;query_text:string|null;page_size:number;sort_by:string}; Returns:Json }
      mission_control_period: { Args:{wid:string;only_mine:boolean;show_tasks:boolean;show_time:boolean;from_day:string;to_day:string}; Returns:Json }
      management_advisor_period: { Args:{wid:string;from_day:string;to_day:string}; Returns:Json }
      command_center_task_page: { Args: { wid:string; person:string|null; stage:string; page_number:number }; Returns:Json }
      mission_control_summary: { Args:{wid:string;only_mine:boolean;show_tasks:boolean;show_time:boolean}; Returns:Json }
      hide_staff_invitation: {Args:{wid:string|null;target:string};Returns:undefined}
      cancel_staff_invitation: {Args:{wid:string;invite_email:string;expected_expiry:string};Returns:undefined}
      staff_invitation_delivery_lifecycle: {Args:{wid:string|null};Returns:(StaffInvitationLifecycle & {
        delivery_status:string|null;can_resend:boolean
      })[]}
      staff_invitation_lifecycle: {Args:{wid:string|null};Returns:StaffInvitationLifecycle[]}
      search_invitation_workspaces: {Args:{term:string;after_id:string|null};Returns:{id:string;name:string}[]}
      platform_invitation_workspaces: {Args:Record<PropertyKey,never>;Returns:{id:string;name:string}[]}
      platform_unfinished_invitation_accounts: {Args:Record<PropertyKey,never>;Returns:{
        invitation_id:string;workspace_id:string;workspace_name:string;member_id:string;email:string;created_at:string
      }[]}
      remove_unfinished_invitation_account: {Args:{wid:string;target:string;member:string;confirmation:string};Returns:undefined}
      platform_recoverable_accounts: {Args:Record<PropertyKey,never>;Returns:{
        member_id:string;email:string;display_name:string;workspace_id:string|null;workspace_name:string|null;
        previous_role:string|null;removed_at:string|null;has_workspace:boolean
      }[]}
      revoke_platform_administrator: {Args:{member:string;confirmation:string};Returns:undefined}
      remove_workspace_access: {Args:{wid:string;member:string;successor:string|null};Returns:undefined}
      refresh_staff_invitation_email: {Args:{invite_email:string};Returns:string|null}
      staff_invitation_recipient: {Args:{invite_code:string};Returns:Json}
      staff_invitation_link_status: {Args:{invite_code:string};Returns:string|null}
      portal_entry_workspace: { Args: Record<PropertyKey,never>; Returns:string|null }
      issue_staff_invitation: { Args:{wid:string;invite_email:string;invite_role:string;department:string|null;
        invite_name:string;invite_title:string;supervisor:string|null;send_email:boolean}; Returns:string }
      finish_workspace_user_creation: { Args:{wid:string;member:string;ticket:string;requested_role:string;
        department:string|null;supervisor:string|null}; Returns:undefined }
      staff_manager_choices: { Args:{wid:string};
        Returns:{member_id:string;display_name:string;member_role:string;department_code:string|null}[] }
      staff_reporting_lines: { Args:{wid:string;members:string[]};
        Returns:{member_id:string;reports_to:string|null;supervisor_name:string|null}[] }
      staff_invitation_details: { Args:{wid:string}; Returns:(Functions['staff_invitation_status']['Returns'][number]
        & {reports_to:string|null;supervisor_name:string|null})[] }
      set_invitation_supervisor: { Args:{wid:string;invite_email:string;expected_expiry:string;supervisor:string|null}; Returns:undefined }
      saved_report_review: { Args:{wid:string;rid:string}; Returns:Json }
      assign_saved_report_reviewer: { Args:{wid:string;rid:string;reviewer:string|null}; Returns:undefined }
      portal_notification_feed: { Args:{mode:string;before_event:string|null;read_filter:string;area_filter:string|null;
        start_at:string|null;end_at:string|null}; Returns:Json }
      set_portal_notification_state: { Args:{target:string|null;through_event:string|null;mark_read:boolean}; Returns:undefined }
      portal_notification_inbox: { Args:{include_items:boolean;before_event:string|null}; Returns:Json }
      mark_portal_notification_read: { Args:{target:string|null;through_event:string|null}; Returns:undefined }
      portal_notification_topic_settings: { Args:{wid:string}; Returns:Json }
      preview_portal_notification_topic: { Args:{wid:string;selected_mappings:string[]}; Returns:Json }
      change_portal_notification_topic: { Args:{wid:string;operation:string;topic_id:string|null;expected_revision:number|null;
        topic_name:string|null;topic_enabled:boolean|null;selected_mappings:string[]|null}; Returns:string|null }
      google_worker_configured: { Args:{expected_origin:string;secret_digest:string}; Returns:boolean }
      notification_channel_preferences: { Args:{muted_areas:string[]|null;email_choice:boolean|null;push_choice:boolean|null};
        Returns:{email_enabled:boolean;push_enabled:boolean}[] }
      portal_push_device: { Args:{actor:string;session_key:string;address:string;operation:'lookup'|'bind'|'remove'}; Returns:boolean }
      claim_notification_deliveries: { Args:{enable_email:boolean;enable_push:boolean}; Returns:{
        id:string;claim:string;channel:'email'|'push';address:string;attempts:number
      }[] }
      complete_notification_delivery: { Args:{job:string;claim:string;result:string;delay_seconds:number|null}; Returns:boolean }
      notification_preferences: { Args:{muted_areas:string[]|null}; Returns:string[] }
      google_set_enabled: { Args:{wid:string;requested:boolean}; Returns:undefined }
      google_grant_statuses: { Args:{wid:string}; Returns:Json }
      google_read_grant: { Args:{wid:string;source_name:string}; Returns:Json }
      google_write_grant: { Args:{wid:string;actor:string;source_name:string;encrypted:string|null;initiated_at:string|null}; Returns:undefined }
      google_mark_grant_permission: { Args:{wid:string;source_name:string;expected_revision:string}; Returns:undefined }
      google_save_mapping: { Args:{wid:string;actor:string;client:string;source_name:string;resource:string;resource_label:string;
        manager:string|null;source_timezone:string|null;source_currency:string|null;history:number;refresh:number;
        pilot_priorities:string;verified_revision:string|null}; Returns:undefined }
      google_set_mapping_sync: { Args:{wid:string;mapping:string;requested:boolean}; Returns:undefined }
      google_report_rollup: { Args:{mapping:string;current_start:string;current_end:string;previous_start:string}; Returns:Json }
      google_claim_sync: { Args:{batch_size:number}; Returns:Json }
      google_claim_client_sync: { Args:{wid:string;actor:string;client:string;source_name:string;mapping:string}; Returns:Json }
      google_prepare_sync: { Args:{mapping:string;token:string;resource_label:string;source_timezone:string|null;source_currency:string|null}; Returns:Json }
      google_finish_sync: { Args:{mapping:string;token:string;outcome:string;bundle:Json;retry_seconds:number}; Returns:boolean }
      task_progress_statuses: { Args:{wid:string;department:string|null;only_mine:boolean}; Returns:{
        assignee:string|null; active:number; in_review:number; finished:number; rated:number; rating_points:number; statuses:Json
      }[] }
      task_assignees: { Args:{wid:string}; Returns:string[] }
      task_progress_details: { Args:{wid:string;department:string|null;only_mine:boolean}; Returns:{
        assignee:string|null; active:number; in_review:number; finished:number; rated:number; rating_points:number; statuses:Json; titles:Json
      }[] }
      save_signal_topic_keywords: { Args:{wid:string;topic:string;expected_phrases:Json;new_phrases:Json}; Returns:undefined }
      add_signal_topic: { Args:{wid:string;topic_name:string}; Returns:string }
      workspace_signal_topic_types: { Args:{wid:string}; Returns:string[] }
      staff_reporting_options: { Args: { wid:string; members:string[] }; Returns:{member_id:string; options:Json}[] }
      set_staff_supervisor: { Args: { wid:string; member:string; supervisor:string|null; previous:string|null }; Returns:undefined }
      signal_sentiment_catalog: { Args: { wid:string }; Returns:{code:string;name:string;archived:boolean}[] }
      change_signal_sentiment: { Args: { wid:string;operation:string;sentiment_code:string;expected_name:string;sentiment_name:string }; Returns:undefined }
      command_center_analytics: { Args: { wid:string }; Returns:Json }
      management_advisor_kpis: { Args: { wid:string }; Returns:Json }
      management_advisor_settings: { Args:{
        wid:string;next_instructions:string|null;next_criteria:string|null;next_priority:string|null
      }; Returns:Json }
      management_advisor_pilot: { Args: { wid:string; next_enabled:boolean|null }; Returns:boolean }
      can_administer_accounts: { Args: Record<PropertyKey, never>; Returns: boolean }
      delete_my_account: { Args: { confirmation:string }; Returns: undefined }
      member_move_destinations: { Args: { wid:string }; Returns: {id:string;name:string}[] }
      move_workspace_member: { Args: { wid:string;member:string;destination:string }; Returns: undefined }
      is_platform_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      staff_roster: {
        Args: { wid: string }; Returns: (Functions['staff_directory']['Returns'][number] & { joined_at: string })[]
      }
      platform_user_accounts: { Args: { wid: string | null }; Returns: {
        member_id: string; email: string | null; display_name: string; job_title: string; member_role: string;
        department_code: string | null; created_at: string; approval_pending: boolean; editable: boolean; deletable: boolean;
        custom_role_name: string | null
      }[] }
      prepare_platform_user_creation: {
        Args: { wid: string | null; requested_role: string; department: string | null }; Returns: undefined
      }
      finish_platform_user_creation: {
        Args: { wid: string | null; member: string; ticket: string; requested_role: string; department: string | null }; Returns: undefined
      }
      cancel_platform_user_creation: { Args: { member: string; ticket: string }; Returns: boolean }
      edit_platform_user: { Args: {
        wid: string | null; member: string; member_name: string; title: string; requested_role: string | null; department: string | null
      }; Returns: undefined }
      delete_platform_user: { Args: { wid: string | null; member: string; confirmation: string }; Returns: {
        avatar_revision: string | null; avatar_cleanup_revision: string | null
      } }
      agent_workspace_access: { Args: { wid: string }; Returns: {
        oauth_client_id: string; resource_uri: string; expires_at: string; management_enabled: boolean
      }[] }
      grant_agent_workspace_access: {
        Args: { wid: string; client_identifier: string; resource: string; management: boolean }; Returns: undefined
      }
      set_agent_workspace_management: {
        Args: { wid: string; client_identifier: string; resource: string; enabled: boolean }; Returns: undefined
      }
      agent_workspace_operation: { Args: { resource: string; wid: string; operation: string; payload: Json }; Returns: Json }
      change_competitor_category: {
        Args: { wid: string; operation: string; original_name: string; expected_description: string; category_name: string; category_description: string }
        Returns: undefined
      }
      read_competitor_classifications: { Args: { wid: string }; Returns: Json }
      agent_competitor_classifications: { Args: { resource: string; wid: string }; Returns: Json }
      save_agent_competitor_classification: {
        Args: { resource: string; wid: string; category_name: string; description: string }; Returns: Json
      }
      current_account_display_name: { Args: Record<PropertyKey, never>; Returns: string }
      my_account_approval: { Args: Record<PropertyKey, never>; Returns: 'missing' | 'pending' | 'approved' | 'password-required' | 'disabled' }
      pending_account_approvals: { Args: { page_offset: number; page_size?: number }; Returns: {
        user_id: string; email: string; requested_at: string; email_confirmed: boolean; total: number
      }[] }
      platform_user_events: {
        Args: { category: string; person: string; before_event: number | null }
        Returns: { event_id: number; happened_at: string; event_code: string; actor_email: string | null;
          user_email: string | null; same_user: boolean; workspace_name: string | null }[]
      }
      platform_user_log_page: { Args:{category:string;person:string;before_event:number|null;removed:boolean;from_day:string|null;to_day:string|null;page_size?:number};
        Returns:{total:number;items:ApplicationDatabase['public']['Functions']['platform_user_log_view']['Returns'];
          days?:{day:string;kind:'sign-in'|'account'|'staff'|'work';events:number}[]} }
      platform_user_log_view: {
        Args: { category:string; person:string; before_event:number|null; removed:boolean }
        Returns: ApplicationDatabase['public']['Functions']['platform_user_events']['Returns']
      }
      set_platform_user_log_visibility: { Args:{target_event:number|null;next_removed:boolean}; Returns:number }
      approve_account: { Args: { member: string }; Returns: undefined }
      delete_staff_account: { Args: { wid: string; member: string; confirmation: string }; Returns: {
        avatar_revision: string | null; avatar_cleanup_revision: string | null
      } }
      my_demo_workspace: { Args: Record<PropertyKey, never>; Returns: string | null }
      create_demo_workspace: { Args: Record<PropertyKey, never>; Returns: string }
      remove_demo_workspace: { Args: Record<PropertyKey, never>; Returns: undefined }
      collection_provider_status: { Args: { wid: string }; Returns: { provider: string; configured: boolean; schedule_ready: boolean; retry_at: string | null }[] }
      delete_workspace_task: { Args: { wid:string; tid:string; confirmation:string }; Returns:undefined }
      review_source: NullableArgument<Functions['review_source'], 'decision' | 'rights'>
      save_source_review: { Args: { wid:string; sid:string; decision:string; rights:string }; Returns: { run_id:string|null; outcome:string }[] }
      source_collection_status: { Args: { wid:string }; Returns: { source_id:string; state:string; created_at:string; rows_saved:number }[] }
      remove_collection_history: { Args:{wid:string;rid:string|null}; Returns:undefined }
      listening_activity_range: { Args: { wid:string; from_day:string; to_day:string }; Returns: { day:string; through_day:string; posts:number; comments:number; reactions:number|null; shares:number|null }[] }
      listening_activity: { Args: { wid:string }; Returns: { day:string; posts:number; comments:number; reactions:number|null; shares:number|null }[] }
      save_source_collection_schedule: {
        Args: { wid:string; sid:string; cadence:string; every_minutes:number|null; local_time:string|null; local_date:string|null }
        Returns: undefined
      }
      queue_web_collection: { Args: { wid: string; sid: string | null; parent_id: string | null; use_checkpoint: boolean }; Returns: string }
      claim_web_collection_page: { Args: { wid: string; target_id: string }; Returns: (Functions['claim_listening_page']['Returns'][number] & { provider: 'creatorcrawl' | 'scrapecreators'; api_key: string })[] }
      pending_signal_classification: { Args: { wid: string }; Returns: { id: string; content: string; revision: string; market: string }[] }
      listening_flags: { Args: { wid: string }; Returns: (Functions['listening_flags']['Returns'][number] & { client_id: string | null; client_name: string | null })[] }
      begin_business_search: { Args: { wid: string }; Returns: string }
      finish_business_search: { Args: { rid: string; result: string; charged: number | null }; Returns: undefined }
      /** The page number of each business that is a lead already, with the lead only for who may open it. */
      known_businesses: { Args: { wid: string; pages: string[] }; Returns: Record<string,string|null> }
      add_found_business: { Args: { wid: string; page: string; business: string; word: string }; Returns: { already: boolean; lead: string | null } }
      /** The link of the post behind each task, only for its assignee and for who may read the post. */
      task_links: { Args: { wid: string; ids: string[] }; Returns: Record<string,string> }
      /** The lead behind each task that has one, null for who may not open the lead. The name is the interest without the right to contact details. */
      task_leads: { Args: { wid: string; ids: string[] }; Returns: Record<string,{lead:string;name:string|null;deal:string|null}|null> }
      /** Only the answers that are sent change. */
      change_task: { Args: { wid: string; task: string; change: Partial<{title:string;description:string;priority:string;due_on:string|null;due_time:string|null}> }; Returns: undefined }
      /** Null for who may not open the task. `manages` may remove what others wrote. */
      task_thread: { Args: { wid: string; task: string }; Returns: TaskThread|null }
      task_comment: { Args: { wid: string; task: string; cmd: {text:string}|{remove:string} }; Returns: undefined }
      /** The same steps as `crm_file`. */
      task_file: { Args: { wid: string; cmd: {kind:'add';task:string;name:string;format:string;bytes:number}|{kind:'done'|'failed'|'open'|'remove';file:string} }
        Returns: {file:string;format?:string} }
      save_signal_classifications: { Args: { wid: string; p_actor: string; model_provider: string; classifications: Json }; Returns: number }
      signal_keyword_rules: { Args: { wid: string }; Returns: import('./database.types').Json }
      save_signal_keyword_changes: { Args: { wid: string; expected_rules: Json; new_rules: Json }; Returns: undefined }
      set_signal_keyword_rules: { Args: { wid: string; new_rules: import('./database.types').Json }; Returns: undefined }
      read_agent_signal_topics: { Args: { resource: string; wid: string }; Returns: import('./database.types').Json }
      signal_ai_provider: { Args: { wid:string }; Returns: string }
      set_workspace_access_level: { Args: { wid: string; member: string; requested_level: string }; Returns: undefined }
      workspace_builtin_roles: {
        Args: { wid: string }
        Returns: { role_code: string; name: string; archived: boolean }[]
      }
      staff_section_access: { Args:{wid:string;member:string}; Returns:{feature:string;allowed:boolean;override:boolean|null;level_override:'view'|'editor'|'full'|null;access_level:'view'|'editor'|'full';default_level:'view'|'editor'|'full'}[] }
      staff_function_access: { Args:{wid:string;member:string}; Returns:{section:string;target:string;label:string;blocked:string[]}[] }
      save_staff_function_access: { Args:{wid:string;member:string;overrides:Json;levels:Json;changes:Json}; Returns:undefined }
      save_staff_section_access: { Args:{wid:string;member:string;overrides:Json;levels?:Json}; Returns:undefined }
      workspace_feature_access: { Args:{wid:string}; Returns:{feature:string;allowed:boolean;access_level:'view'|'editor'|'full'}[] }
      read_workspace_builtin_permissions: { Args:{wid:string;builtin_role:string}; Returns:Json }
      save_workspace_builtin_section_access: {
        Args:{wid:string;builtin_role:string;sections:Json;restrict_writes:boolean;levels:Json;expected:Json}
        Returns:undefined
      }
      read_workspace_custom_role_editor: { Args:{wid:string;role_id:string}; Returns:Json }
      save_workspace_custom_section_access: {
        Args:{wid:string;role_id:string|null;role_name:string;role_access:'view'|'editor'|'full';allowed_features:string[];levels:Json;expected:Json}
        Returns:string
      }
      save_workspace_builtin_permissions: { Args:{wid:string;builtin_role:string;sections:Json;restrict_writes:boolean}; Returns:undefined }
      save_workspace_builtin_role: {
        Args: { wid: string; builtin_role: string; role_name: string | null; archive_role: boolean | null }
        Returns: undefined
      }
      workspace_custom_roles: {
        Args: { wid: string }
        Returns: { role_id: string; name: string; access_level: 'view' | 'editor' | 'full'; features: string[]; member_count: number }[]
      }
      workspace_member_custom_roles: {
        Args: { wid: string; member_ids: string[] }
        Returns: { member_id: string; role_id: string; name: string; access_level: 'view' | 'editor' | 'full' }[]
      }
      save_workspace_custom_role: {
        Args: { wid: string; custom_role: string | null; role_name: string; role_access: 'view' | 'editor' | 'full'; allowed_features: string[] }
        Returns: string
      }
      delete_workspace_custom_role: { Args: { wid: string; custom_role: string }; Returns: undefined }
      assign_workspace_custom_role: {
        Args: { wid: string; member: string; custom_role: string; department: string | null }
        Returns: undefined
      }
      update_listening_source: { Args: { wid: string; sid: string; label: string; target_reference: string; purpose: string; brand: string }; Returns: undefined }
      delete_listening_source: { Args: { wid: string; sid: string; confirmation: string }; Returns: undefined }
      change_live_timer: { Args: { wid: string; command: string; expected: string|null; tid: string|null; entry_note: string; kind: string; account: string|null }; Returns: Json }
      set_signal_ai_provider: { Args: { wid:string; provider_name:string }; Returns: undefined }
      begin_ai_category_classification: { Args: {wid:string; record_kind:string; target_id:string}; Returns:Json }
      finish_ai_category_classification: { Args: {wid:string; actor_id:string; record_kind:string; target_id:string;
        revision:string; category_name:string; provider_name:string}; Returns:boolean }
      change_campaign: { Args: { wid:string; cid:string; operation:string; label:string; goal:string; first_day:string|null; last_day:string|null }; Returns:boolean }
      import_meta_campaigns: { Args: { wid:string; actor_id:string; pid:string; account_id:string; campaign_rows:Json }; Returns:number }
      connect_meta_page_credential: { Args: { wid:string; actor_id:string; selected_id:string; selected_name:string;
        selected_token:string; selected_ig_id:string|null; selected_ig_name:string|null }; Returns:undefined }
      meta_refresh_credentials: { Args: { wid:string; lease:string }; Returns: Array<Functions['get_meta_page_tokens']['Returns'][number] & { page_only:boolean }> }
      set_weekly_hours: {Args:{wid:string;member:string;week_of:string;target:number;days:number[]};Returns:undefined}
      working_hours: {Args:{wid:string;anchor_day:string;period_unit:string;scheduled_only:boolean};Returns:{
        member_id:string;member_name:string;first_day:string;last_day:string;logged_seconds:number;planned_seconds:number;
        target_hours:number|null;planned_days:number;working_days:number[];can_plan:boolean
      }[]}
      time_log: {
        Args: Pick<Functions['time_insights']['Args'], 'wid' | 'period_code' | 'scope_code' | 'kind_filter' | 'status_filter' | 'page_number'>
        Returns: Functions['time_insights']['Returns']
      }
      task_progress: {
        Args: { wid:string; department:string|null; only_mine:boolean }
        Returns: { assignee:string|null; active:number; in_review:number; finished:number; rated:number; rating_points:number }[]
      }
      task_review_analytics: { Args:{wid:string;only_mine:boolean}; Returns:{
        active:number;in_review:number;finished:number;rated:number;rating_points:number;ratings:number[]
      }[] }
      workspace_member_profiles: {
        Args: { wid:string; member_ids:string[] }
        Returns: { member_id:string; display_name:string|null; job_title:string|null; email:string|null;
          member_role:string; department_name:string|null; custom_role_name:string|null }[]
      }
      workspace_member_monthly_hours: {
        Args: { wid:string; member:string }
        Returns: { seconds:number; task_seconds:number; monthly_target:number|null }[]
      }
      workspace_member_progress: {
        Args: { wid:string; member:string }
        Returns: { active:number; in_review:number; finished:number; rated:number; rating_points:number }[]
      }
      workspace_team_directory: {
        Args: { wid:string }
        Returns: { member_id:string; email:string|null; member_role:string }[]
      }
      dismiss_listening_evidence: { Args: { wid:string; sid:string; surface:string }; Returns: undefined }
      dismiss_crisis_alert: { Args: { wid:string; latest_id:string }; Returns: undefined }
      delete_workspace_department: { Args: { wid:string; department_code:string; confirmation:string }; Returns: undefined }
      remove_workspace_staff: { Args: { wid:string; member:string }; Returns: undefined }
      staff_invitation_active: { Args: { invite_code:string }; Returns: boolean }
      delete_own_account: { Args: { member:string; confirmation:string }; Returns: undefined }
      save_workspace_department: {
        Args: { wid:string; department_code:string; department_name:string; creating:boolean }
        Returns: undefined
      }
      save_owner_staff_details: {
        Args: { wid:string; member:string; member_name:string; title:string; supervisor:string|null; hours_per_month:number|null }
        Returns: undefined
      }
      owner_staff_workload: {
        Args: { wid:string; member_ids:string[] }
        Returns: { member_id:string; reports_to:string|null; supervisor_name:string|null; job_title:string|null;
          monthly_hours:number|null; active_accounts:number; logged_seconds:number }[]
      }
      platform_avatar_photos: {
        Args: { member_ids:string[] }
        Returns: { member_id:string; avatar_revision:string; avatar_format:'jpg'|'webp' }[]
      }
      workspace_avatar_photos: {
        Args: { wid:string; member_ids:string[] }
        Returns: { member_id:string; avatar_revision:string; avatar_format:'jpg'|'webp' }[]
      }
      review_workspace_task: {
        Args: { wid:string; tid:string; expected_assignee:string; stars:number|null; feedback:string; request_changes:boolean }
        Returns: undefined
      }
      update_staff_access: NullableArgument<Functions['update_staff_access'], 'department'>
      create_staff_email_invite: NullableArgument<Functions['create_staff_email_invite'], 'department'>
      set_collection_monthly_quota: NullableArgument<Functions['set_collection_monthly_quota'], 'aid'>
      set_source_time_account: NullableArgument<Functions['set_source_time_account'], 'aid'>
      save_time_account: NullableArgument<Functions['save_time_account'], 'account'>
      client_list: { Args:{wid:string}; Returns:{clients:import('../modules/workspace/clients').ClientRow[];limits?:import('../modules/workspace/clients').ClientLimits} }
      client_page: { Args:{wid:string;client:string}; Returns:import('../modules/workspace/clients').ClientRecord }
      save_client: { Args:{wid:string;client:string|null;seen:number|null;change:import('../modules/workspace/clients').ClientChange}; Returns:string }
      save_client_limits: { Args:{wid:string;limits:import('../modules/workspace/clients').ClientLimits}; Returns:undefined }
      link_client: { Args:{wid:string;kind:'project'|'social';record:string;client:string|null}; Returns:undefined }
      reserve_client_file: { Args:{wid:string;client:string;asset_name:string;asset_format:string;asset_bytes:number}; Returns:string }
      time_account_group_catalog: { Args: { wid: string }; Returns: { code: string; name: string }[] }
      save_time_account_group: { Args: { wid: string; group_code: string | null; group_name: string }; Returns: string }
      delete_time_account_group: { Args: { wid: string; group_code: string; confirmation: string }; Returns: undefined }
      delete_time_account: { Args: { wid: string; account: string; confirmation: string }; Returns: undefined }
      reserve_workspace_asset_replacement: {
        Args: { wid: string; asset: string; expected_revision: string; asset_name: string; asset_format: string; asset_bytes: number }
        Returns: string
      }
      finish_workspace_asset_replacement: {
        Args: { wid: string; asset: string; staged: string; expected_revision: string; uploaded: boolean }
        Returns: string | null
      }
      remove_workspace_asset: { Args: { wid: string; asset: string; expected_revision: string }; Returns: string }
      workspace_asset_cleanup: { Args: { wid: string; completed: string[] }; Returns: string[] }
      update_workspace_project: { Args: { wid: string; pid: string; label: string; brand_name: string; details: string }; Returns: undefined }
      delete_workspace_project: { Args: { wid: string; pid: string; confirmation: string }; Returns: undefined }
      delete_workspace_report: { Args: { wid: string; rid: string; confirmation: string }; Returns: undefined }
      start_account_time_entry: NullableArgument<Functions['start_account_time_entry'], 'account' | 'tid'>
      log_account_cairo_time: NullableArgument<Functions['log_account_cairo_time'], 'account' | 'tid' | 'editing'>
      time_insights: NullableArgument<Functions['time_insights'], 'start_date' | 'end_date' | 'person_id' | 'account_filter'>
      assign_workspace_task: NullableArgument<Functions['assign_workspace_task'], 'assignee_id'>
      set_member_department: NullableArgument<Functions['set_member_department'], 'department'>
      log_cairo_time: NullableArgument<Functions['log_cairo_time'], 'tid' | 'editing'>
      start_time_entry: NullableArgument<Functions['start_time_entry'], 'tid'>
      review_time_entry: NullableArgument<Functions['review_time_entry'], 'stars'>
      record_time: NullableArgument<Functions['record_time'], 'tid'>
      timer_command: NullableArgument<Functions['timer_command'], 'tid'>
      save_workspace_credential: NullableArgument<Functions['save_workspace_credential'], 'app_identifier'>
      read_agent_workspace: NullableArgument<Functions['read_agent_workspace'], 'wid'>
    }
  }
}
