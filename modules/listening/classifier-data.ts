import type { SupabaseClient } from '@supabase/supabase-js'
import type { ApplicationDatabase } from '../../lib/database.ts'

export async function readSignalClassifier(db:SupabaseClient<ApplicationDatabase>,wid:string) {
  const configuration = await db.rpc('worker_signal_classification_with_topics',{wid})
  return configuration.error && ['PGRST202','42883'].includes(configuration.error.code)
    ? db.rpc('worker_signal_classification',{wid})
    : configuration
}
