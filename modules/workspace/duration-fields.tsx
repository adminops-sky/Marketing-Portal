'use client'

import { useState } from 'react'
import { Field } from '@/components/fields'
import { FormSelect } from '@/components/ui/filter-select'
import { Input } from '@/components/ui/input'
import { durationBounds, durationDisplay, durationInSeconds, durationModes, durationSelection, durationUnits, type DurationMode, type DurationUnit } from './duration-filter'
import type { TimeQuery } from './time-management'
import styles from './operations.module.css'

export function DurationFields({ query }: { query:TimeQuery }) {
  const [selection,setSelection] = useState(() => durationSelection(query))
  const {unit,mode} = selection
  const [values,setValues] = useState(() => {
    const parsed = durationBounds(query)
    function initialize(name:'minimum'|'maximum',seconds:number|null) {
      if (seconds!==null) return {text:durationDisplay(seconds,unit).value,seconds}
      const raw = query[name]
      return {text:typeof raw==='string' ? raw.slice(0,30) : '',seconds}
    }
    return {
      minimum:initialize('minimum',parsed.valid ? parsed.min : null),
      maximum:initialize('maximum',parsed.valid ? parsed.max : null),
    }
  })
  function changeUnit(next:DurationUnit) {
    setSelection(current=>({...current,unit:next}))
    setValues(current=>{
      const convert = ({text,seconds}:typeof current.minimum) => {
        const exact = seconds ?? durationInSeconds(text,unit)
        return exact===null ? {text,seconds:null} : {text:durationDisplay(exact,next).value,seconds:exact}
      }
      return {minimum:convert(current.minimum),maximum:convert(current.maximum)}
    })
  }
  function field(name:'minimum'|'maximum',label:string,required:boolean) {
    const {text,seconds} = values[name]
    const approximate = seconds!==null && durationDisplay(seconds,unit).approximate
    return <div className={styles.durationBound}>
      <Field label={label}><Input name={name} value={text} maxLength={30} required={required}
        inputMode="decimal" autoComplete="off" onChange={event=>setValues(current=>({
          ...current,[name]:{text:event.target.value,seconds:null},
        }))}/></Field>
      {seconds!==null && <input type="hidden" name={name+'Seconds'} value={seconds}/>}
      {approximate && <small>Approximate display. The filter keeps {seconds} seconds.</small>}
    </div>
  }
  return <>
    <FormSelect label="Duration" name="duration" options={Object.entries(durationModes).map(([value,label])=>({value,label}))}
      value={mode} onValueChange={value=>setSelection(current=>({...current,mode:value as DurationMode}))}/>
    {mode!=='any' && <>
      <FormSelect label="Duration unit" name="unit" options={Object.keys(durationUnits).map(value=>({value,label:value[0].toUpperCase()+value.slice(1)}))}
        value={unit} onValueChange={value=>changeUnit(value as DurationUnit)}/>
      {(mode==='atLeast'||mode==='between') && field('minimum','Minimum duration',mode==='atLeast')}
      {(mode==='lessThan'||mode==='between') && field('maximum','Maximum duration',mode==='lessThan')}
    </>}
  </>
}
