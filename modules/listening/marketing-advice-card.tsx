'use client'

import Link from 'next/link'
import { useActionState } from 'react'
import { Submit } from '@/components/submit'
import { connectionLost } from '@/lib/connection-lost'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import type { MarketingAdviceState } from './marketing-advice'
import { generateMarketingAdvice } from './marketing-advice-action'

export function MarketingAdviceCard({workspace,canManageProvider}:{workspace:string;canManageProvider:boolean}) {
  const [result,generate,pending] = useActionState<MarketingAdviceState>(()=>generateMarketingAdvice(workspace)
    .catch(error=>({error:connectionLost(error)})),null)
  const signalPath = workspaceViewPath(workspace,'signals')
  return <section className="panel" aria-labelledby="marketing-advice">
    <header className="panel-header flex-wrap">
      <div><h2 id="marketing-advice">Marketing advice</h2>
        <p>Get suggested actions based on the last 30 days of collected signals.</p></div>
      <form action={generate}><Submit>{result && 'suggestions' in result ? 'Generate new advice' : 'Generate advice'}</Submit></form>
    </header>
    <div aria-live="polite" aria-busy={pending}>
      {result && 'error' in result && <p className="px-4 pb-4 text-sm" role="status">{result.error}{' '}
        {result.setup && canManageProvider && <Link className="quiet-link" href={workspaceViewPath(workspace,'integrations')+'?setup=ai#classification'}>Set up AI</Link>}
      </p>}
      {result && 'suggestions' in result && <>
        <p className="px-4 pt-3 text-xs text-muted-foreground">Drafted with {result.providerName}</p>
        <ol className="space-y-3 px-4 pb-4 pt-2">{result.suggestions.map(({action,evidence})=>{
          const topic = evidence.topic ?? 'unclassified'
          const href = signalPath+'?'+new URLSearchParams({topic,sentiment:evidence.sentiment,period:'30d'})
          return <li key={topic+'-'+evidence.sentiment} className="border-t border-border pt-3">
            <p className="text-sm font-medium" dir="auto">{action}</p>
            <Link href={href} className="quiet-link text-xs capitalize">{topic} · {evidence.sentimentLabel ?? evidence.sentiment} · {evidence.records.toLocaleString('en')} {evidence.records===1?'signal':'signals'}</Link>
          </li>
        })}</ol>
      </>}
    </div>
  </section>
}
