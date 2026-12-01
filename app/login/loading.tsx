import { Brand } from '@/components/brand'
import { Skeleton } from '@/components/ui/skeleton'
import styles from './login.module.css'

export default function AuthLoading() {
  return <main className={styles.page} role="status" aria-label="Loading account form" aria-busy="true">
    <div className={styles.layout} aria-hidden="true">
      <div className={styles.brandPanel}><Brand prominent/></div>
      <div className={styles.content}>
        <Skeleton className="mb-5 h-8 w-3/4"/>
        <div className={styles.form}>{[1,2,3].map(row=><Skeleton key={row} className="h-11 w-full"/>)}</div>
      </div>
    </div>
  </main>
}
