import { useId, type ReactNode } from 'react'
import styles from './platform.module.css'

/** One part of a long form: what it is about beside its fields. */
export function FormSection({title,about,children}:{title:string;about?:ReactNode;children:ReactNode}) {
  const id=useId()
  return <div role="group" aria-labelledby={id} className={styles.formSection}>
    <div><h3 id={id}>{title}</h3>{about && <p>{about}</p>}</div>
    <div className={styles.formFields}>{children}</div>
  </div>
}
