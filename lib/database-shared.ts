import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from './database.types.ts'

type Functions = Database['public']['Functions']

// Generated RPC types don't describe which parameters accept null.
export type NullableArgument<Function extends { Args: object }, Key extends keyof Function['Args']> =
  Omit<Function, 'Args'> & {
    Args: Omit<Function['Args'], Key> & { [Property in Key]: Function['Args'][Property] | null }
  }

// Both collection workers use these RPCs. Keep the scheduler independent of web-only types.
export type CollectionFunctions = Pick<Functions,
  'renew_collection_provider_lease' | 'worker_collection_provider_key' | 'enqueue_due_collections' | 'read_collection_classifications'
> & {
  authorize_collection_scheduler: { Args: { candidate: string }; Returns: boolean }
  hosted_collection_workspaces: {
    Args: Record<PropertyKey, never>
    Returns: { workspace_id: string; provider: string; target_id: string | null }[]
  }
  claim_hosted_collection_page: {
    Args: { wid: string; provider_name: string; target_id: string | null }
    Returns: Functions['claim_listening_page']['Returns']
  }
  worker_market: { Args: { rid: string }; Returns: string | null }
  worker_competitor_posts: { Args: { rid: string; external_ids: string[] }; Returns: string[] }
  worker_signal_classification: { Args: { wid: string }; Returns: Json }
  worker_signal_classification_with_topics: { Args: { wid: string }; Returns: Json }
  finish_rate_limited_collection_page: NullableArgument<Functions['finish_rate_limited_collection_page'], 'charged'>
  finish_collection_page: NullableArgument<Functions['finish_collection_page'], 'charged' | 'continuation'>
}

export type CollectionDatabase = Pick<Database, '__InternalSupabase'> & {
  public: {
    Tables: Record<never, never>
    Views: Record<never, never>
    Functions: CollectionFunctions
  }
}

export type CollectionClient = Pick<SupabaseClient<CollectionDatabase>, 'rpc'>
