import Link from 'next/link'
import { Suspense } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import type { requireWorkspace } from '@/modules/workspace/session'
import { CategorySettings, SentimentSettings } from './category-settings'
import { keywordRulesSchema, signalTopics } from './classify'
import { KeywordSettings } from './keyword-settings'
import { LabelsSheet } from './labels-sheet'
import { competitorClassificationCatalog } from './work-classification'
import styles from './signals.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
const tabs = {topics:'Topics',categories:'Post categories',sentiments:'Sentiments'}

/** The button and its sheet. `params` are the choices of the page behind it, and `asked` is what its address asks for. */
export function LabelsButton({ctx,path,params,tab,asked}:{ctx:Context;path:string;params:URLSearchParams;tab:keyof typeof tabs;asked:unknown}) {
  const loading = <div className="grid gap-3" role="status" aria-label="Loading topics and labels"><Skeleton className="h-11"/><Skeleton className="h-24"/><Skeleton className="h-24"/></div>
  return <LabelsSheet open={typeof asked==='string'} loading={loading}
    openHref={path+'?'+new URLSearchParams([...params,['settings',tab]])} closeHref={path+(params.size ? '?'+params : '')}>
    <Suspense fallback={loading}><LabelSettings ctx={ctx} tab={typeof asked==='string' && Object.hasOwn(tabs,asked) ? asked : tab}/></Suspense>
  </LabelsSheet>
}

async function LabelSettings({ctx,tab}:{ctx:Context;tab:string}) {
  const wid = ctx.workspace.id
  const [settings,catalog,sentiments] = await Promise.all([ctx.db.rpc('signal_keyword_rules',{wid}),
    ctx.db.rpc('read_competitor_classifications',{wid}),ctx.db.rpc('signal_sentiment_catalog',{wid})])
  const rules = settings.error ? undefined : keywordRulesSchema.safeParse(settings.data).data
  return <Tabs defaultValue={tab}>
    <TabsList>{Object.entries(tabs).map(([value,name])=><TabsTrigger key={value} value={value}>{name}</TabsTrigger>)}</TabsList>
    <TabsContent value="topics"><section className={styles.rulesSection}>
      <p>English or Arabic phrases that give a new signal its topic.</p>
      {rules ? <KeywordSettings key={wid} workspace={wid} topics={signalTopics} rules={rules}/> : <p role="status">Keyword rules could not be loaded.</p>}
      {ctx.features.includes('integrations') && <Link className="quiet-link" href={workspaceViewPath(wid,'integrations')+'?setup=ai#classification'}>AI settings <ArrowUpRight size={14} aria-hidden="true"/></Link>}
    </section></TabsContent>
    <TabsContent value="categories"><CategorySettings wid={wid} catalog={competitorClassificationCatalog.safeParse(catalog.data).data}/></TabsContent>
    <TabsContent value="sentiments"><SentimentSettings wid={wid} catalog={sentiments.data ?? undefined}/></TabsContent>
  </Tabs>
}
