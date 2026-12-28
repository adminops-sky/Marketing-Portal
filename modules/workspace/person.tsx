'use client'

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { PresenceDot } from './presence'
import { ProfileAvatar } from './profile-avatar-image'
import styles from './profile-photo.module.css'

const Photos = createContext<ReadonlyMap<string,string>>(new Map())

/** Photos for the people below. They follow the page, so a slow lookup never holds it back. */
export function PersonPhotos({photos,children}:{photos:Promise<Map<string,string>>;children:ReactNode}) {
  const [known,setKnown] = useState<ReadonlyMap<string,string>>(new Map())
  useEffect(()=>{
    let current = true
    photos.then(found=>{ if (current) setKnown(found) },()=>{})
    return ()=>{ current = false }
  },[photos])
  return <Photos value={known}>{children}</Photos>
}

/** The photo of a person, or the first letter of the name, next to it. */
export function Person({id,name,initial=name,size=24}:{id?:string|null;name:string;initial?:string;size?:number}) {
  const photoUrl = useContext(Photos).get(id ?? '')
  return <span className={styles.person}>{id && <ProfileAvatar photoUrl={photoUrl} initial={initial} size={size}/>}<bdi>{name}</bdi>{id && <PresenceDot member={id}/>}</span>
}
