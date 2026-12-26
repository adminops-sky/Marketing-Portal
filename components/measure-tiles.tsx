import styles from './measure-tiles.module.css'

export type Measure<K extends string = string> = {key:K;label:string;value:string;note?:string}

/** Totals under a chart. Choosing one plots it, so every measure is read on its own scale. */
export function MeasureTiles<K extends string>({label,measures,selected,onSelect}:{
  label:string;measures:Measure<K>[];selected:K;onSelect:(key:K)=>void
}) {
  return <div role="group" aria-label={label} className={styles.tiles}>
    {measures.map(({key,label:name,value,note})=><button key={key} type="button" aria-pressed={key===selected} onClick={()=>onSelect(key)}>
      <span>{name}</span><strong>{value}</strong>{note && <small>{note}</small>}
    </button>)}
  </div>
}
