'use client'

import { Menu } from '@base-ui/react/menu'
import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { themeStorageKey as key } from '@/lib/theme'

const event = 'jupiter-theme-change'
const options = [
  { value:'system', label:'System', icon:Monitor },
  { value:'light', label:'Light', icon:Sun },
  { value:'dark', label:'Dark', icon:Moon },
] as const

function preference() {
  return document.documentElement.dataset.theme ?? 'system'
}

function apply(value:string) {
  if (value==='light' || value==='dark') document.documentElement.dataset.theme=value
  else delete document.documentElement.dataset.theme
}

function subscribe(change:()=>void) {
  function synchronize(update:StorageEvent) {
    if (update.key!==null && update.key!==key) return
    change()
  }
  window.addEventListener(event,change)
  window.addEventListener('storage',synchronize)
  return () => {
    window.removeEventListener(event,change)
    window.removeEventListener('storage',synchronize)
  }
}

export function ThemePreference() {
  const selected = useSyncExternalStore(subscribe,preference,()=> 'system')
  return <Menu.RadioGroup aria-label="Appearance" value={selected} onValueChange={value=>{
    apply(value)
    try { localStorage.setItem(key,value) } catch { /* The current document can still change theme. */ }
    window.dispatchEvent(new Event(event))
  }}>
    <div className="menu-caption">Appearance</div>
    {options.map(({value,label,icon:Icon})=><Menu.RadioItem className="menu-item" key={value} value={value} closeOnClick={false}>
      <Icon size={16} aria-hidden="true"/><span className="menu-item-label">{label}</span>
      <Menu.RadioItemIndicator><Check size={15} className="menu-selected" aria-hidden="true"/></Menu.RadioItemIndicator>
    </Menu.RadioItem>)}
  </Menu.RadioGroup>
}
