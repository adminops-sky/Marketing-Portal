'use client'

import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import styles from './settings.module.css'

export function AgentPrompts({ endpoint, workspace, listening, projects, management }: {
  endpoint: string | null; workspace: string; listening: boolean; projects: boolean; management: boolean
}) {
  const [feedback, setFeedback] = useState<{ id: string; message: string; copied: boolean } | null>(null)
  const prompts = [
    { title: 'Workspace summary', text: `Give me a brief overview of ${workspace} using the workspace counts I can access.` },
    ...(projects ? [{ title: 'Project roster', text: `List the projects in ${workspace} and group them by brand.` }] : []),
    ...(listening ? [
      { title: 'Top signal topics', text: `Which topics generated the most signals in ${workspace} over the last 30 days, for the clients I can open?` },
      { title: 'Review priorities', text: `Which topics in ${workspace} have the most negative or sarcastic signals and pending reviews in the last 30 days, for the clients I can open?` },
      ...(management ? [{title:'Add a competitor classification',text:`List the competitor classifications in ${workspace}. Help me define a category and write a description. Ask me to confirm the wording before saving it.`}] : []),
    ] : []),
  ]
  async function copy(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setFeedback({ id, message: id + ' copied.', copied: true })
    } catch {
      setFeedback({ id, message: 'Clipboard unavailable. Select and copy the text directly.', copied: false })
    }
  }
  return <div className={styles.agentBody}>
    {endpoint ? <div className={styles.endpoint}>
      <code>{endpoint}</code>
      <Button type="button" variant="outline" size="lg" onClick={() => void copy('MCP endpoint',endpoint)}>
        {feedback?.copied && feedback.id === 'MCP endpoint' ? <Check aria-hidden="true"/> : <Copy aria-hidden="true"/>} Copy endpoint
      </Button>
    </div> : <p className={styles.endpoint}>Set APP_URL to the portal’s public HTTPS origin to enable the MCP endpoint.</p>}
    <div className={styles.prompts}>
      {prompts.map(({ title, text }) => <button key={title} type="button" className={styles.prompt} onClick={() => void copy(title,text)} aria-label={'Copy prompt: ' + title}>
        <span><strong>{title}</strong>{feedback?.copied && feedback.id === title ? <Check size={15} aria-hidden="true"/> : <Copy size={15} aria-hidden="true"/>}</span>
        <small>{text}</small>
      </button>)}
    </div>
    <p className={styles.copyStatus} role="status">{feedback?.message}</p>
  </div>
}
