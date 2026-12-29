import type { CollectionClient } from '../../lib/database-shared.ts'

export async function readSignalClassifier(db:CollectionClient,wid:string) {
  const configuration = await db.rpc('worker_signal_classification_with_topics',{wid})
  return configuration.error && ['PGRST202','42883'].includes(configuration.error.code)
    ? db.rpc('worker_signal_classification',{wid})
    : configuration
}
