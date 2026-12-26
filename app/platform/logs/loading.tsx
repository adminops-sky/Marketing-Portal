import styles from '../platform.module.css'

export default function LoadingUserLogs() {
  return <main className={styles.page} aria-busy="true">
    <div className={styles.heading}><div><h1>User logs</h1><p role="status">Loading activity…</p></div></div>
  </main>
}
