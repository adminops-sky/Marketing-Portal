import Image from 'next/image'
import styles from './brand.module.css'

export function Brand({ prominent = false }: { prominent?: boolean }) {
  return <div className={prominent ? styles.prominent : styles.brand}>
    <Image src="/logo.svg" width={36} height={36} alt="" loading="eager" unoptimized/>
    <span className="brand-name">Marketing Portal</span>
  </div>
}
