import 'server-only'
import { serviceDatabase } from '@/lib/supabase'
import { requireWorkspace } from '@/modules/workspace/session'
import { classifySignals, classifierOptions, workspaceClassifierSchema } from './classify'
import { readSignalClassifier } from './classifier-data'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

export async function classifyPendingSignals(ctx: Context, testing = false) {
  if (!ctx.listeningWrite) return 'permission'
  const wid = ctx.workspace.id
  const service = serviceDatabase()
  if (!service) return 'classificationUnavailable'
  const config = await readSignalClassifier(service,wid)
  const settings = workspaceClassifierSchema.safeParse(config.data).data
  if (!settings) return 'classificationUnavailable'
  const options = classifierOptions(settings,process.env.GEMINI_MODEL)
  if (options.provider === 'off' || !options.key) return 'classificationKeyRequired'
  const { data, error } = await ctx.db.rpc('pending_signal_classification',{wid})
  if (error) return error.code==='PT429' ? 'rate' : error.code==='PGRST202' ? 'migration' : 'classificationUnavailable'

  if (testing) {
    const example = [{external_id:'synthetic',content:'Is the blue model in stock for delivery this week?'}]
    const sample = (await classifySignals(example,options)).get('synthetic')
    return sample && sample.classification_method!=='keyword' ? 'classificationTestPassed' : 'classificationUnavailable'
  }
  if (!data.length) return 'classificationCaughtUp'
  const results = await classifySignals(data.map(row=>({external_id:row.id,content:row.content})),{...options,market:data[0].market})
  const updates = data.flatMap(row=>{
    const result = results.get(row.id)
    if (!result || result.classification_method==='keyword') return []
    return [{ id:row.id, revision:row.revision, sentiment:result.sentiment, topic:result.topic,
      segment:result.segment, summary:result.summary, safety:result.classification_method==='safety-regex' }]
  })
  if (!updates.length) return 'classificationUnavailable'
  const saved = await service.rpc('save_signal_classifications',{
    wid,p_actor:ctx.user,model_provider:options.provider,classifications:updates,
  })
  if (saved.error) return 'classificationUnavailable'
  return saved.data ? 'classificationBatchSaved' : 'classificationCaughtUp'
}
