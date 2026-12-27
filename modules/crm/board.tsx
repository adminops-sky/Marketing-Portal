import type { ReactNode } from 'react'
import Link from 'next/link'
import s from './sales.module.css'

export type Lane<Item>={
  id:string;name:string;color?:string
  /** A line above the name, such as the phase or the amount. */
  caption?:ReactNode
  /** Everything in this stage. `items` holds only the first ones, and `more` leads to the rest. */
  total:number;items:Item[];more:string
}

/** Records as cards in one column for each stage. Cards that may move can be dragged, and each card has its own stage menu for the keyboard. */
export function Board<Item extends {id:string}>({label,lanes,empty,drop,children}:{
  label:string;lanes:Lane<Item>[];empty:string;drop:(item:Item,lane:string)=>void;children:(item:Item)=>ReactNode
}) {
  const largest=Math.max(1,...lanes.map(lane=>lane.total))
  return <div className={s.board} role="region" aria-label={label} tabIndex={0}>
    {lanes.map(({id,name,color,caption,total,items,more})=><section key={id} aria-label={name} data-empty={!total || undefined} onDragOver={event=>event.preventDefault()}
      onDrop={event=>{
        event.preventDefault()
        const item=lanes.flatMap(lane=>lane.id===id ? [] : lane.items).find(row=>row.id===event.dataTransfer.getData('text/plain'))
        if (item) drop(item,id)
      }}>
      <p className={s.phase}>{caption}</p>
      <h3><span aria-hidden style={{background:color}}/>{name} · {total.toLocaleString('en-GB')}</h3>
      <div className={s.share} aria-hidden><span style={{width:total/largest*100+'%',background:color}}/></div>
      {!items.length && <p className="p-3 text-sm text-muted-foreground">{empty}</p>}
      {items.map(children)}
      {total>items.length && <Link className={s.more} href={more}>View all {total.toLocaleString('en-GB')}</Link>}
    </section>)}
  </div>
}
