import { ChevronDown } from 'lucide-react'
import { Empty } from '@/components/fields'
import { formatPortalTime } from '@/lib/portal-time'
import type { GoogleTagComparison, GoogleTagItem, GoogleTagVersion } from './contracts'
import styles from './google.module.css'

const kindLabels = { tag: 'Tags', trigger: 'Triggers', variable: 'Variables' } as const
const kinds = ['tag', 'trigger', 'variable'] as const

function TagInventory({ items }: { items: GoogleTagItem[] }) {
  return <div className={styles.tableScroll} role="region" aria-label="Tag Manager inventory" tabIndex={0}>
    <table><caption className="sr-only">Tag Manager configuration</caption>
      <thead><tr><th scope="col">Name</th><th scope="col">Kind</th><th scope="col">Type</th></tr></thead>
      <tbody>{items.map(item => <tr key={`${item.kind}:${item.id}`}>
        <th scope="row">{item.name}</th><td>{kindLabels[item.kind].slice(0, -1)}</td><td>{item.type || 'Unavailable'}</td>
      </tr>)}</tbody>
    </table>
  </div>
}

function Version({ version, title }: { version: GoogleTagVersion | null; title: string }) {
  return <article className={styles.version}>
    <h3>{title}</h3>
    {version ? <><p><strong>{version.name || 'Version ' + version.id}</strong><small>Version ID {version.id}</small></p>
      <dl className={styles.tagCounts}>{kinds.map(kind => <div key={kind}>
        <dt>{kindLabels[kind]}</dt><dd>{version.items.filter(item => item.kind === kind).length}</dd>
      </div>)}</dl>
      {version.items.length > 0 && <details>
        <summary><ChevronDown size={15} aria-hidden="true"/> View configuration</summary>
        <TagInventory items={version.items}/>
      </details>}
    </> : <p>No published snapshot is available.</p>}
  </article>
}

export function GoogleTagReport({ comparison }: { comparison: GoogleTagComparison }) {
  const changes = comparison.publishedChanges
  const groups = changes ? [
    { title: 'Added', items: changes.added },
    { title: 'Removed', items: changes.removed },
    { title: 'Changed', items: changes.changed },
  ].filter(group => group.items.length) : []
  return <>
    <section className="panel" aria-labelledby="google-tag-versions">
      <header className="panel-header"><div>
        <h2 id="google-tag-versions">Published container versions</h2>
        <p>Google Tag Manager configuration observed <time dateTime={comparison.observedAt}>{formatPortalTime(comparison.observedAt)}</time>.</p>
      </div></header>
      <div className={styles.versions}>
        <Version title="Live version" version={comparison.current}/>
        <Version title="Previous observed live version" version={comparison.previous}/>
      </div>
    </section>
    <section className="panel" aria-labelledby="google-tag-changes">
      <header className="panel-header"><div>
        <h2 id="google-tag-changes">Published changes</h2>
        <p>Inspect tags, triggers and variables that changed between the captured live versions.</p>
      </div></header>
      {!changes ? <Empty title="Comparison unavailable">Two published versions must be captured before changes can be compared.</Empty>
        : !groups.length ? <Empty title="No configuration differences">The captured live versions have the same tags, triggers and variables.</Empty>
        : <div className={styles.tagChanges}>{groups.map(group => <details key={group.title}>
          <summary><ChevronDown size={15} aria-hidden="true"/> {group.title} <span className="badge">{group.items.length}</span></summary>
          <TagInventory items={group.items}/>
        </details>)}</div>}
    </section>
  </>
}
