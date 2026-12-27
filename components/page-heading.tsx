import type { ReactNode } from 'react'

export function PageHeading({ title, description, action }: { title: string; description: ReactNode; action?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1><p className="page-description">{description}</p></div>{action}</header>
}
