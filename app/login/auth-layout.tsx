import type { ReactNode } from 'react'
import { Brand } from '@/components/brand'
import { Toaster } from '@/components/ui/sonner'
import styles from './login.module.css'

export function AuthShell({ children, ...props }: { children: ReactNode; role?: string; 'aria-label'?: string; 'aria-busy'?: boolean }) {
  return <main className={styles.page} {...props}>
    <div className={styles.brandPanel}>
      <Brand prominent/>
      {/* The orbit from the logo, drawn at the size of the panel. */}
      <svg className={styles.orbits} viewBox="0 0 600 600" fill="none" aria-hidden="true">
        <defs><linearGradient id="auth-orbit" x1="60" y1="510" x2="510" y2="90" gradientUnits="userSpaceOnUse">
          <stop stopColor="#E8A23B"/><stop offset="1" stopColor="#E8552D"/></linearGradient></defs>
        <circle cx="300" cy="300" r="96" stroke="currentColor"/>
        <circle cx="300" cy="300" r="168" stroke="currentColor"/>
        <circle cx="300" cy="300" r="240" stroke="url(#auth-orbit)" strokeWidth="14"/>
        <circle cx="300" cy="300" r="296" stroke="currentColor"/>
        <circle cx="470" cy="130" r="34" fill="#E8552D"/>
        <circle cx="181" cy="419" r="9" fill="#E8A23B"/>
        <circle cx="300" cy="204" r="6" fill="currentColor"/>
      </svg>
      <p>Tasks, leads, campaigns and listening for one marketing team.</p>
    </div>
    <div className={styles.content}>{children}</div>
  </main>
}

export function AuthLayout({ title, description, children }: { title: string; description: ReactNode; children?: ReactNode }) {
  return <>
    {/* First, so it is listening before a page sends its one-time message. */}
    <Toaster/>
    <AuthShell>
    <section aria-labelledby="auth-heading">
      <header>
        <h1 id="auth-heading">{title}</h1>
        <p>{description}</p>
      </header>
      {children}
    </section>
    </AuthShell>
  </>
}
