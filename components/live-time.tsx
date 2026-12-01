'use client'
import { useSyncExternalStore } from 'react'

function subscribe(callback: () => void) {
  const interval = setInterval(callback,1000)
  return () => clearInterval(interval)
}
function currentSecond() {
  return Math.floor(Date.now()/1000)
}
const stop = () => () => {}

export function LiveTime({ elapsed, resumed }: { elapsed: number; resumed: string | null }) {
  const now = useSyncExternalStore(resumed ? subscribe : stop, currentSecond, () => 0)
  const seconds = elapsed + (now && resumed ? Math.max(0,now-Math.floor(Date.parse(resumed)/1000)) : 0)
  return <>{[Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60].map(n=>String(n).padStart(2,'0')).join(':')}</>
}
