export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      campaigns: {
        Row: {
          ends_on: string | null
          id: string
          name: string
          objective: string
          project_id: string
          starts_on: string | null
          status: string
          workspace_id: string
        }
        Insert: {
          ends_on?: string | null
          id?: string
          name: string
          objective?: string
          project_id: string
          starts_on?: string | null
          status?: string
          workspace_id: string
        }
        Update: {
          ends_on?: string | null
          id?: string
          name?: string
          objective?: string
          project_id?: string
          starts_on?: string | null
          status?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaigns_workspace_id_project_id_fkey"
            columns: ["workspace_id", "project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      meta_daily_metrics: {
        Row: {
          collected_at: string
          day: string
          fb_followers: number | null
          ig_followers: number | null
          ig_media: number | null
          instagram_id: string | null
          origin: string
          page_id: string
          workspace_id: string
        }
        Insert: {
          collected_at: string
          day: string
          fb_followers?: number | null
          ig_followers?: number | null
          ig_media?: number | null
          instagram_id?: string | null
          origin: string
          page_id: string
          workspace_id: string
        }
        Update: {
          collected_at?: string
          day?: string
          fb_followers?: number | null
          ig_followers?: number | null
          ig_media?: number | null
          instagram_id?: string | null
          origin?: string
          page_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_daily_metrics_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_portfolios: {
        Row: {
          claim: string | null
          facebook_comments: Json
          instagram_comments: Json
          instagram_id: string | null
          instagram_name: string | null
          last_attempt: string | null
          origin: string
          page_id: string
          page_name: string
          status: string
          workspace_id: string
        }
        Insert: {
          claim?: string | null
          facebook_comments?: Json
          instagram_comments?: Json
          instagram_id?: string | null
          instagram_name?: string | null
          last_attempt?: string | null
          origin?: string
          page_id: string
          page_name: string
          status?: string
          workspace_id: string
        }
        Update: {
          claim?: string | null
          facebook_comments?: Json
          instagram_comments?: Json
          instagram_id?: string | null
          instagram_name?: string | null
          last_attempt?: string | null
          origin?: string
          page_id?: string
          page_name?: string
          status?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "meta_portfolios_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_members: {
        Row: {
          organization_id: string
          role: string
          user_id: string
        }
        Insert: {
          organization_id: string
          role: string
          user_id: string
        }
        Update: {
          organization_id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_members_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          created_at: string
          id: string
          name: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
        }
        Relationships: []
      }
      projects: {
        Row: {
          brand: string
          created_at: string
          description: string
          id: string
          name: string
          workspace_id: string
        }
        Insert: {
          brand?: string
          created_at?: string
          description?: string
          id?: string
          name: string
          workspace_id: string
        }
        Update: {
          brand?: string
          created_at?: string
          description?: string
          id?: string
          name?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "projects_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      report_drafts: {
        Row: {
          created_at: string
          id: string
          metric_refs: string[]
          narrative: string
          oauth_client_id: string
          report_id: string
          request_id: string
          requested_by: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          state: string
        }
        Insert: {
          created_at?: string
          id?: string
          metric_refs: string[]
          narrative: string
          oauth_client_id: string
          report_id: string
          request_id: string
          requested_by?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          state?: string
        }
        Update: {
          created_at?: string
          id?: string
          metric_refs?: string[]
          narrative?: string
          oauth_client_id?: string
          report_id?: string
          request_id?: string
          requested_by?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_drafts_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      reports: {
        Row: {
          agent_client_id: string | null
          agent_request_id: string | null
          created_at: string
          created_by: string | null
          id: string
          period_end: string
          period_start: string
          snapshot: Json
          title: string
          workspace_id: string
        }
        Insert: {
          agent_client_id?: string | null
          agent_request_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          period_end: string
          period_start: string
          snapshot: Json
          title: string
          workspace_id: string
        }
        Update: {
          agent_client_id?: string | null
          agent_request_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          period_end?: string
          period_start?: string
          snapshot?: Json
          title?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reports_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      signals: {
        Row: {
          summary: string | null
          alert_type: string | null
          classification_method: string | null
          comment_count: number | null
          content: string
          evidence_kind: string
          external_id: string
          id: string
          metrics_observed_at: string | null
          observed_at: string
          parent_signal_id: string | null
          post_category: string | null
          project_id: string
          published_at: string | null
          reactions: number | null
          review_status: string
          search_text: string
          segment: string | null
          sentiment: string
          shares: number | null
          source_id: string
          topic: string | null
          url: string | null
          views: number | null
          workspace_id: string
        }
        Insert: {
          summary?: string | null
          alert_type?: string | null
          classification_method?: string | null
          comment_count?: number | null
          content: string
          evidence_kind?: string
          external_id: string
          id?: string
          metrics_observed_at?: string | null
          observed_at?: string
          parent_signal_id?: string | null
          post_category?: string | null
          project_id: string
          published_at?: string | null
          reactions?: number | null
          review_status?: string
          search_text: string
          segment?: string | null
          sentiment?: string
          shares?: number | null
          source_id: string
          topic?: string | null
          url?: string | null
          views?: number | null
          workspace_id: string
        }
        Update: {
          summary?: string | null
          alert_type?: string | null
          classification_method?: string | null
          comment_count?: number | null
          content?: string
          evidence_kind?: string
          external_id?: string
          id?: string
          metrics_observed_at?: string | null
          observed_at?: string
          parent_signal_id?: string | null
          post_category?: string | null
          project_id?: string
          published_at?: string | null
          reactions?: number | null
          review_status?: string
          search_text?: string
          segment?: string | null
          sentiment?: string
          shares?: number | null
          source_id?: string
          topic?: string | null
          url?: string | null
          views?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "signals_source_id_parent_signal_id_fkey"
            columns: ["source_id", "parent_signal_id"]
            isOneToOne: false
            referencedRelation: "signals"
            referencedColumns: ["source_id", "id"]
          },
          {
            foreignKeyName: "signals_workspace_id_project_id_source_id_fkey"
            columns: ["workspace_id", "project_id", "source_id"]
            isOneToOne: false
            referencedRelation: "sources"
            referencedColumns: ["workspace_id", "project_id", "id"]
          },
        ]
      }
      sources: {
        Row: {
          time_account_id: string | null
          brand_name: string
          continuation_available: boolean
          created_at: string
          eligibility: string
          id: string
          last_success_at: string | null
          listening_purpose: string
          name: string
          next_collection_at: string | null
          platform: string
          project_id: string
          provider: string
          reference: string
          rights_note: string | null
          scheduled_by: string | null
          workspace_id: string
        }
        Insert: {
          time_account_id?: string | null
          brand_name?: string
          continuation_available?: boolean
          created_at?: string
          eligibility?: string
          id?: string
          last_success_at?: string | null
          listening_purpose?: string
          name: string
          next_collection_at?: string | null
          platform: string
          project_id: string
          provider?: string
          reference: string
          rights_note?: string | null
          scheduled_by?: string | null
          workspace_id: string
        }
        Update: {
          time_account_id?: string | null
          brand_name?: string
          continuation_available?: boolean
          created_at?: string
          eligibility?: string
          id?: string
          last_success_at?: string | null
          listening_purpose?: string
          name?: string
          next_collection_at?: string | null
          platform?: string
          project_id?: string
          provider?: string
          reference?: string
          rights_note?: string | null
          scheduled_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sources_workspace_id_time_account_id_fkey"
            columns: ["workspace_id", "time_account_id"]
            isOneToOne: false
            referencedRelation: "time_accounts"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "sources_workspace_id_project_id_fkey"
            columns: ["workspace_id", "project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      sync_runs: {
        Row: {
          time_account_id: string | null
          created_at: string
          credits: number | null
          finished_at: string | null
          id: string
          parent_signal_id: string | null
          project_id: string
          requested_by: string | null
          resume_collection: boolean
          rows_saved: number
          scheduled: boolean
          source_id: string
          started_at: string | null
          state: string
          workspace_id: string
        }
        Insert: {
          time_account_id?: string | null
          created_at?: string
          credits?: number | null
          finished_at?: string | null
          id?: string
          parent_signal_id?: string | null
          project_id: string
          requested_by?: string | null
          resume_collection?: boolean
          rows_saved?: number
          scheduled?: boolean
          source_id: string
          started_at?: string | null
          state?: string
          workspace_id: string
        }
        Update: {
          time_account_id?: string | null
          created_at?: string
          credits?: number | null
          finished_at?: string | null
          id?: string
          parent_signal_id?: string | null
          project_id?: string
          requested_by?: string | null
          resume_collection?: boolean
          rows_saved?: number
          scheduled?: boolean
          source_id?: string
          started_at?: string | null
          state?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sync_runs_workspace_id_time_account_id_fkey"
            columns: ["workspace_id", "time_account_id"]
            isOneToOne: false
            referencedRelation: "time_accounts"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "sync_runs_source_id_parent_signal_id_fkey"
            columns: ["source_id", "parent_signal_id"]
            isOneToOne: false
            referencedRelation: "signals"
            referencedColumns: ["source_id", "id"]
          },
          {
            foreignKeyName: "sync_runs_workspace_id_project_id_source_id_fkey"
            columns: ["workspace_id", "project_id", "source_id"]
            isOneToOne: false
            referencedRelation: "sources"
            referencedColumns: ["workspace_id", "project_id", "id"]
          },
        ]
      }
      tasks: {
        Row: {
          assignee: string | null
          campaign_id: string | null
          client_account_id: string | null
          created_at: string
          created_by: string | null
          description: string
          due_on: string | null
          id: string
          priority: string
          project_id: string | null
          signal_id: string | null
          status: string
          title: string
          workspace_id: string
        }
        Insert: {
          assignee?: string | null
          campaign_id?: string | null
          client_account_id?: string | null
          created_at?: string
          created_by?: string | null
          description?: string
          due_on?: string | null
          id?: string
          priority?: string
          project_id?: string | null
          signal_id?: string | null
          status?: string
          title: string
          workspace_id: string
        }
        Update: {
          assignee?: string | null
          campaign_id?: string | null
          client_account_id?: string | null
          created_at?: string
          created_by?: string | null
          description?: string
          due_on?: string | null
          id?: string
          priority?: string
          project_id?: string | null
          signal_id?: string | null
          status?: string
          title?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_client_account_fk"
            columns: ["workspace_id", "client_account_id"]
            isOneToOne: false
            referencedRelation: "time_accounts"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "tasks_workspace_id_assignee_fkey"
            columns: ["workspace_id", "assignee"]
            isOneToOne: false
            referencedRelation: "workspace_members"
            referencedColumns: ["workspace_id", "user_id"]
          },
          {
            foreignKeyName: "tasks_workspace_id_project_id_campaign_id_fkey"
            columns: ["workspace_id", "project_id", "campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["workspace_id", "project_id", "id"]
          },
          {
            foreignKeyName: "tasks_workspace_id_project_id_fkey"
            columns: ["workspace_id", "project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "tasks_workspace_id_project_id_signal_id_fkey"
            columns: ["workspace_id", "project_id", "signal_id"]
            isOneToOne: false
            referencedRelation: "signals"
            referencedColumns: ["workspace_id", "project_id", "id"]
          },
        ]
      }
      time_account_assignments: {
        Row: {
          account_id: string
          assigned_at: string
          user_id: string
          workspace_id: string
        }
        Insert: {
          account_id: string
          assigned_at?: string
          user_id: string
          workspace_id: string
        }
        Update: {
          account_id?: string
          assigned_at?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_account_assignments_workspace_id_account_id_fkey"
            columns: ["workspace_id", "account_id"]
            isOneToOne: false
            referencedRelation: "time_accounts"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_account_assignments_workspace_id_user_id_fkey"
            columns: ["workspace_id", "user_id"]
            isOneToOne: false
            referencedRelation: "workspace_members"
            referencedColumns: ["workspace_id", "user_id"]
          },
        ]
      }
      time_accounts: {
        Row: {
          credits_used_current_period: number
          monthly_credit_quota: number
          quota_period_start: string
          account_group: string
          archived_at: string | null
          created_at: string
          id: string
          name: string
          workspace_id: string
        }
        Insert: {
          credits_used_current_period?: number
          monthly_credit_quota?: number
          quota_period_start?: string
          account_group: string
          archived_at?: string | null
          created_at?: string
          id?: string
          name: string
          workspace_id: string
        }
        Update: {
          credits_used_current_period?: number
          monthly_credit_quota?: number
          quota_period_start?: string
          account_group?: string
          archived_at?: string | null
          created_at?: string
          id?: string
          name?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_accounts_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      time_entries: {
        Row: {
          account_id: string | null
          edited: boolean
          elapsed_seconds: number
          ended_at: string | null
          entry_kind: string
          entry_source: string
          id: string
          note: string
          resumed_at: string | null
          review_note: string
          review_rating: number | null
          review_status: string
          reviewed_at: string | null
          reviewed_by: string | null
          started_at: string
          state: string
          task_id: string | null
          user_id: string
          workspace_id: string
        }
        Insert: {
          account_id?: string | null
          edited?: boolean
          elapsed_seconds?: number
          ended_at?: string | null
          entry_kind?: string
          entry_source?: string
          id?: string
          note?: string
          resumed_at?: string | null
          review_note?: string
          review_rating?: number | null
          review_status?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          started_at?: string
          state: string
          task_id?: string | null
          user_id: string
          workspace_id: string
        }
        Update: {
          account_id?: string | null
          edited?: boolean
          elapsed_seconds?: number
          ended_at?: string | null
          entry_kind?: string
          entry_source?: string
          id?: string
          note?: string
          resumed_at?: string | null
          review_note?: string
          review_rating?: number | null
          review_status?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          started_at?: string
          state?: string
          task_id?: string | null
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_entries_account_fk"
            columns: ["workspace_id", "account_id"]
            isOneToOne: false
            referencedRelation: "time_accounts"
            referencedColumns: ["workspace_id", "id"]
          },
          {
            foreignKeyName: "time_entries_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_entries_workspace_id_task_id_fkey"
            columns: ["workspace_id", "task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["workspace_id", "id"]
          },
        ]
      }
      time_entry_notes: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          entry_id: string
          id: string
        }
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          entry_id: string
          id?: string
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          entry_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_entry_notes_entry_id_fkey"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "time_entries"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_assets: {
        Row: {
          byte_size: number
          created_at: string
          created_by: string | null
          file_format: string
          id: string
          object_name: string
          state: string
          workspace_id: string
        }
        Insert: {
          byte_size: number
          created_at?: string
          created_by?: string | null
          file_format: string
          id?: string
          object_name: string
          state?: string
          workspace_id: string
        }
        Update: {
          byte_size?: number
          created_at?: string
          created_by?: string | null
          file_format?: string
          id?: string
          object_name?: string
          state?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_assets_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_departments: {
        Row: {
          code: string
          is_core: boolean
          name: string
          workspace_id: string
        }
        Insert: {
          code: string
          is_core?: boolean
          name: string
          workspace_id: string
        }
        Update: {
          code?: string
          is_core?: boolean
          name?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_departments_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_members: {
        Row: {
          department_code: string | null
          display_name: string
          job_title: string
          role: string
          user_id: string
          workspace_id: string
        }
        Insert: {
          department_code?: string | null
          display_name?: string
          job_title?: string
          role: string
          user_id: string
          workspace_id: string
        }
        Update: {
          department_code?: string | null
          display_name?: string
          job_title?: string
          role?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_members_department_fkey"
            columns: ["workspace_id", "department_code"]
            isOneToOne: false
            referencedRelation: "workspace_departments"
            referencedColumns: ["workspace_id", "code"]
          },
          {
            foreignKeyName: "workspace_members_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspaces: {
        Row: {
          credits_used_current_period: number
          monthly_credit_quota: number
          quota_period_start: string
          created_at: string
          id: string
          name: string
          organization_id: string
        }
        Insert: {
          credits_used_current_period?: number
          monthly_credit_quota?: number
          quota_period_start?: string
          created_at?: string
          id?: string
          name: string
          organization_id: string
        }
        Update: {
          credits_used_current_period?: number
          monthly_credit_quota?: number
          quota_period_start?: string
          created_at?: string
          id?: string
          name?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspaces_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      department_tasks: {
        Args: { wid: string; department: string }
        Returns: Database["public"]["Tables"]["tasks"]["Row"][]
        SetofOptions: { from: "*"; to: "tasks"; isOneToOne: false; isSetofReturn: true }
      }
      collection_daily_usage: {
        Args: {wid: string}
        Returns: {
          provider: string
          daily_credits: number
          charged_credits: number
          quota_credits: number
          reserved_credits: number
          pending_charges: number
          unknown_charges: number
          workspace_started: number
          workspace_reserved: number
          workspace_limit: number
          can_reserve: boolean
          resets_at: string
        }[]
      }
      collection_monthly_usage: {
        Args: { wid: string }
        Returns: {
          account_id: string | null
          account_name: string
          period_start: string
          quota: number
          used: number
        }[]
      }
      read_collection_classifications: {
        Args: { external_ids: string[]; rid: string }
        Returns: {
          alert_type: string | null
          classification_method: string
          external_id: string
          segment: string
          sentiment: string
          summary: string
          topic: string
        }[]
      }
      set_collection_monthly_quota: {
        Args: { aid: string; quota: number; wid: string }
        Returns: undefined
      }
      set_source_time_account: {
        Args: { aid: string; sid: string; wid: string }
        Returns: undefined
      }
      add_time_note: {
        Args: { body: string; eid: string; wid: string }
        Returns: undefined
      }
      create_staff_email_invite: {
        Args: { wid: string; invite_email: string; invite_role: string; department: string; invite_name: string; invite_title: string }
        Returns: string
      }
      staff_directory: {
        Args: { wid: string }
        Returns: {
          member_id: string
          email: string | null
          member_role: string
          department_code: string | null
          display_name: string
          job_title: string
          avatar_revision: string | null
        }[]
      }
      staff_invitation_status: {
        Args: { wid: string }
        Returns: {
          email: string
          display_name: string
          member_role: string
          department_code: string | null
          status: 'pending' | 'accepted'
          updated_at: string
          expires_at: string | null
        }[]
      }
      update_staff_access: {
        Args: { wid: string; member: string; requested_role: string; department: string }
        Returns: undefined
      }
      agent_workspace_grants: {
        Args: { wid: string }
        Returns: {
          expires_at: string
          oauth_client_id: string
          resource_uri: string
        }[]
      }
      approve_time_entries: {
        Args: { entries: string[]; stars: number; wid: string }
        Returns: undefined
      }
      assign_workspace_task: {
        Args: { assignee_id: string; tid: string; wid: string }
        Returns: undefined
      }
      can_accept_workspace_invite: {
        Args: { invite_code: string }
        Returns: boolean
      }
      claim_collection: {
        Args: { wid: string }
        Returns: {
          platform: string
          reference: string
          run_id: string
        }[]
      }
      claim_collection_page: {
        Args: { wid: string }
        Returns: {
          cursor_value: string
          platform: string
          reference: string
          resuming: boolean
          run_id: string
        }[]
      }
      claim_collection_provider_page: {
        Args: { provider_name: string; wid: string }
        Returns: {
          cursor_value: string
          platform: string
          reference: string
          resuming: boolean
          run_id: string
        }[]
      }
      claim_listening_page: {
        Args: { provider_name: string; target_id?: string; wid: string }
        Returns: {
          cursor_value: string
          parent_signal_id: string
          parent_url: string
          platform: string
          reference: string
          resuming: boolean
          run_id: string
        }[]
      }
      claim_meta_refresh: {
        Args: { wid: string }
        Returns: {
          claim: string
          page_id: string
        }[]
      }
      disconnect_meta_portfolio: { Args: { wid: string }; Returns: undefined }
      finish_meta_portfolio_refresh: {
        Args: {
          fb: number | null
          fb_comments: Json
          ig: number | null
          ig_comments: Json
          lease: string
          media: number | null
          outcome: string
          wid: string
        }
        Returns: undefined
      }
      get_meta_graph_token: {
        Args: { wid: string; actor_id: string }
        Returns: { user_token: string; revision: string; expires_at: string | null }[]
      }
      get_meta_page_tokens: {
        Args: { wid: string; lease: string }
        Returns: {
          page_token: string
          user_token: string | null
          instagram_id: string | null
          instagram_name: string | null
        }[]
      }
      pending_meta_snapshots: { Args: { batch_size: number }; Returns: { workspace_id: string }[] }
      select_meta_page: {
        Args: {
          actor_id: string
          authorization_revision: string
          selected_id: string
          selected_ig_id: string | null
          selected_ig_name: string | null
          selected_name: string
          selected_token: string
          wid: string
        }
        Returns: undefined
      }
      set_meta_graph_token: {
        Args: { wid: string; actor_id: string; long_lived_token: string; expires_at: string | null }
        Returns: undefined
      }
      take_meta_oauth_budget: { Args: { wid: string }; Returns: boolean }
      take_meta_page_budget: { Args: { wid: string }; Returns: boolean }
      collection_credit_limits: {
        Args: { wid: string }
        Returns: {
          daily_credits: number
          provider: string
        }[]
      }
      collection_ready: { Args: { wid: string }; Returns: boolean }
      collection_ready_for_provider: {
        Args: { provider_name: string; wid: string }
        Returns: boolean
      }
      correct_reviewed_time_entry: {
        Args: {
          eid: string
          end_local: string
          entry_note: string
          kind: string
          reason: string
          start_local: string
          wid: string
          work_date: string
        }
        Returns: Json
      }
      create_report: {
        Args: {
          first_day: string
          label: string
          last_day: string
          wid: string
        }
        Returns: string
      }
      create_workspace: { Args: { workspace_name: string }; Returns: string }
      create_workspace_for_user: {
        Args: { workspace_name: string }
        Returns: string
      }
      create_workspace_invite: {
        Args: { invite_email: string; invite_role: string; wid: string }
        Returns: string
      }
      create_workspace_person_invite: {
        Args: {
          department: string
          invite_email: string
          invite_name?: string
          invite_role: string
          invite_title?: string
          wid: string
        }
        Returns: string
      }
      delete_workspace: { Args: { wid: string; confirmation: string }; Returns: undefined }
      delete_own_time_entry: {
        Args: { eid: string; wid: string }
        Returns: undefined
      }
      enqueue_due_collections: { Args: { wid: string }; Returns: number }
      facebook_voice: {
        Args: { days: number; pid: string; wid: string }
        Returns: Json
      }
      finish_collection: {
        Args: { charged: number; evidence: Json; result: string; rid: string }
        Returns: number
      }
      finish_collection_page: {
        Args: {
          charged: number
          continuation: string
          evidence: Json
          result: string
          rid: string
        }
        Returns: number
      }
      finish_meta_refresh: {
        Args: {
          fb: number
          ig: number
          lease: string
          media: number
          outcome: string
          wid: string
        }
        Returns: undefined
      }
      finish_rate_limited_collection_page: {
        Args: { charged: number; retry_seconds: number; rid: string }
        Returns: number
      }
      finish_workspace_asset: {
        Args: { asset: string; uploaded: boolean; wid: string }
        Returns: undefined
      }
      freeze_agent_report: {
        Args: {
          first_day: string
          label: string
          last_day: string
          request_key: string
          resource: string
          wid: string
        }
        Returns: Json
      }
      get_agent_report: {
        Args: { resource: string; snapshot_id: string; wid: string }
        Returns: Json
      }
      grant_agent_report_access: {
        Args: {
          access_level: string
          client_identifier: string
          resource: string
          wid: string
        }
        Returns: undefined
      }
      grant_agent_workspace: {
        Args: { client_identifier: string; resource: string; wid: string }
        Returns: undefined
      }
      integration_settings: {
        Args: { wid: string }
        Returns: {
          app_id: string
          provider: string
          updated_at: string
        }[]
      }
      jupiter_mcp_access_token_hook: { Args: { event: Json }; Returns: Json }
      list_agent_reports: {
        Args: { resource: string; wid: string }
        Returns: Json
      }
      listening_breakdown: {
        Args: { wid: string }
        Returns: { topic: string | null; sentiment: string; records: number }[]
      }
      listening_flags: {
        Args: { wid: string }
        Returns: {
          flag: string
          latest_id: string
          records: number
          topic_name: string
        }[]
      }
      log_account_cairo_time: {
        Args: {
          account: string
          editing: string
          end_local: string
          entry_note: string
          kind: string
          start_local: string
          tid: string
          wid: string
          work_date: string
        }
        Returns: Json
      }
      log_cairo_time: {
        Args: {
          editing: string
          end_local: string
          entry_note: string
          kind: string
          start_local: string
          tid: string
          wid: string
          work_date: string
        }
        Returns: Json
      }
      move_task: {
        Args: { new_status: string; tid: string; wid: string }
        Returns: undefined
      }
      overview: { Args: { wid: string }; Returns: Json }
      queue_post_comments: {
        Args: { post_id: string; wid: string }
        Returns: string
      }
      queue_source: { Args: { sid: string; wid: string }; Returns: string }
      queue_source_page: {
        Args: { sid: string; use_checkpoint: boolean; wid: string }
        Returns: string
      }
      read_agent_workspace: {
        Args: { resource: string; section: string; wid: string }
        Returns: Json
      }
      record_time: {
        Args: {
          end_time: string
          entry_note: string
          start_time: string
          tid: string
          wid: string
        }
        Returns: string
      }
      redeem_workspace_invite: {
        Args: { invite_code: string }
        Returns: string
      }
      redeem_workspace_invite_for_user: {
        Args: { invite_code: string }
        Returns: string
      }
      remove_workspace_credential: {
        Args: { provider_name: string; wid: string }
        Returns: undefined
      }
      renew_collection_lease: { Args: { wid: string }; Returns: undefined }
      renew_collection_provider_lease: {
        Args: { provider_name: string; wid: string }
        Returns: undefined
      }
      renew_cron_collection_lease: {
        Args: { provider_name: string; wid: string }
        Returns: undefined
      }
      report_agent_capabilities: { Args: { resource: string }; Returns: string }
      reserve_workspace_asset: {
        Args: {
          asset_bytes: number
          asset_format: string
          asset_name: string
          wid: string
        }
        Returns: string
      }
      review_report_draft: {
        Args: {
          decision: string
          draft_id: string
          snapshot_id: string
          wid: string
        }
        Returns: undefined
      }
      review_signal: {
        Args: { polarity: string; review: string; sid: string; wid: string }
        Returns: undefined
      }
      review_source: {
        Args: { decision: string; rights: string; sid: string; wid: string }
        Returns: undefined
      }
      review_time_entry: {
        Args: {
          decision: string
          eid: string
          feedback: string
          stars: number
          wid: string
        }
        Returns: undefined
      }
      revoke_agent_workspace: {
        Args: { client_identifier: string; resource: string; wid: string }
        Returns: undefined
      }
      save_agent_report: {
        Args: {
          body: string
          metrics: string[]
          request_key: string
          resource: string
          snapshot_id: string
          wid: string
        }
        Returns: Json
      }
      save_time_account: {
        Args: {
          account: string
          account_name: string
          group_code: string
          is_archived: boolean
          wid: string
        }
        Returns: string
      }
      save_workspace_credential: {
        Args: {
          app_identifier: string
          provider_name: string
          secret_value: string
          wid: string
        }
        Returns: undefined
      }
      set_collection_credit_limit: {
        Args: { credits: number; provider_name: string; wid: string }
        Returns: undefined
      }
      set_listening_purpose: {
        Args: { brand: string; purpose: string; sid: string; wid: string }
        Returns: undefined
      }
      set_member_department: {
        Args: { department: string; member: string; wid: string }
        Returns: undefined
      }
      set_source_schedule: {
        Args: { enabled: boolean; sid: string; wid: string }
        Returns: undefined
      }
      set_time_account_assignment: {
        Args: {
          account: string
          is_assigned: boolean
          member: string
          wid: string
        }
        Returns: undefined
      }
      start_account_time_entry: {
        Args: {
          account: string
          entry_note: string
          kind: string
          tid: string
          wid: string
        }
        Returns: undefined
      }
      start_time_entry: {
        Args: { entry_note: string; kind: string; tid: string; wid: string }
        Returns: undefined
      }
      take_password_budget: {
        Args: { actor_id: string; max_requests?: number }
        Returns: boolean
      }
      take_workspace_budget: {
        Args: { operation_name: string; wid: string }
        Returns: boolean
      }
      time_account_members: {
        Args: { account: string; wid: string }
        Returns: Json
      }
      time_account_options: { Args: { wid: string }; Returns: Json }
      time_account_registry: { Args: { wid: string }; Returns: Json }
      time_dashboard: {
        Args: {
          kind_filter: string
          page_number: number
          period_code: string
          scope_code: string
          status_filter: string
          wid: string
        }
        Returns: Json
      }
      time_insights: {
        Args: {
          account_filter: string
          end_date: string
          kind_filter: string
          page_number: number
          period_code: string
          person_id: string
          scope_code: string
          start_date: string
          status_filter: string
          wid: string
        }
        Returns: Json
      }
      timer_command: {
        Args: { command: string; entry_note: string; tid: string; wid: string }
        Returns: undefined
      }
      update_workspace_member_role: {
        Args: { member: string; requested_role: string; wid: string }
        Returns: undefined
      }
      update_workspace_person: {
        Args: {
          department: string
          display_name: string
          job_title: string
          member: string
          requested_role: string
          wid: string
        }
        Returns: undefined
      }
      worker_collection_provider_key: {
        Args: { provider_name: string; wid: string }
        Returns: string
      }
      worker_scrapecreators_key: { Args: { wid: string }; Returns: string }
      set_staff_feature_access: {
        Args: { wid: string; member: string; overrides: Json }
        Returns: undefined
      }
      staff_feature_access: {
        Args: { wid: string; member: string }
        Returns: { feature: string; allowed: boolean; override: boolean | null }[]
      }
      workspace_feature_access: {
        Args: { wid: string }
        Returns: { feature: string; allowed: boolean }[]
      }
      workspace_directory: {
        Args: { wid: string }
        Returns: {
          email: string
          member_id: string
          member_role: string
        }[]
      }
      workspace_people: {
        Args: { wid: string }
        Returns: {
          department_code: string
          display_name: string
          email: string
          job_title: string
          member_id: string
          member_role: string
        }[]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
