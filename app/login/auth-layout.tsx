import type { ReactNode } from 'react'
import { Brand } from '@/components/brand'
import styles from './login.module.css'

export function AuthLayout({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <main className={styles.page}>
    <div className={styles.layout}>
      <div className={styles.brandPanel}>
        <Brand prominent/>
        <p>Marketing operations</p>
      </div>
      <section className={styles.content} aria-labelledby="auth-heading">
        <header>
          <h1 id="auth-heading">{title}</h1>
          <p>{description}</p>
        </header>
        {children}
      </section>
    </div>
  </main>
}
