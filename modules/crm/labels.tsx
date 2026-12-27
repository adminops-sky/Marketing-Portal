'use client'

import { useState, type ReactNode } from 'react'
import { Check, Plus, Tag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { ratingLabels } from './filters'
import s from './sales.module.css'

const ratingColors:Record<string,string>={hot:'#b42318',qualified:'#067647',warm:'#b54708',not_qualified:'#98a2b3',cold:'#175cd3'}

export function Rating({value}:{value:string}) {
  return <><span aria-hidden className="chart-key" style={{background:ratingColors[value]}}/>{ratingLabels[value] ?? value}</>
}

/** Without `pick` the rating is only shown. */
export function RatingPicker({value,name,pick}:{value?:string|null;name:string;pick?:(rating:string)=>void}) {
  if (!pick) return value && <strong className={s.rating}><Rating value={value}/></strong>
  return <DropdownMenu>
    <DropdownMenuTrigger className={s.rating} aria-label={(value ? ratingLabels[value] : 'No rating')+'. Change the rating of '+name}>
      {value ? <strong><Rating value={value}/></strong> : 'Rate'}</DropdownMenuTrigger>
    <DropdownMenuContent align="start">
      {[...Object.keys(ratingLabels),''].map(rating=><DropdownMenuItem key={rating} className="menu-item" disabled={rating===(value ?? '')} onClick={()=>pick(rating)}>
        <span className="menu-item-label flex items-center gap-2">{rating ? <Rating value={rating}/> : 'No rating'}</span>
        {rating===(value ?? '') && <Check size={15} aria-hidden/>}</DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>
}

const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase()
type TagChange={add:string[];remove:string[]}
type TagProps={
  /** The tags in use in this workspace, and the ones this lead has. */
  tags:string[];value?:string[]
  /** May add a name that is not in the list yet. */
  create:boolean;title:string;save:(change:TagChange)=>void
}

/** `children` is the button that opens the list. Several leads have no tags in common, so for them the list adds or removes. */
export function TagMenu({children,className,label,disabled,control,...props}:TagProps & {children:ReactNode;className?:string;label?:string;disabled?:boolean
  /** For a list that something else can open too. */
  control?:[open:boolean,setOpen:(open:boolean)=>void]
}) {
  const own=useState(false)
  const [open,setOpen]=control ?? own
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger className={className} disabled={disabled} aria-label={label}>{children}</PopoverTrigger>
    <PopoverContent align="start" className={s.tagMenu}><TagForm {...props} save={change=>{setOpen(false);props.save(change)}}/></PopoverContent>
  </Popover>
}

function TagForm({tags,value,create,title,save}:TagProps) {
  const [picked,setPicked]=useState(value ?? [])
  const [typed,setTyped]=useState('')
  const term=typed.trim()
  const all=[...tags,...picked.filter(name=>!tags.some(tag=>same(tag,name)))]
  const found=all.filter(tag=>tag.toLowerCase().includes(term.toLowerCase()))
  const exact=all.find(tag=>same(tag,term))
  const fresh=create && !!term && !exact && !term.includes(',')
  const has=(name:string)=>picked.some(tag=>same(tag,name))
  const toggle=(name:string,on:boolean)=>setPicked(old=>on ? [...old,name] : old.filter(tag=>!same(tag,name)))
  function use(name:string) {
    if (!has(name)) toggle(name,true)
    setTyped('')
  }
  const change:TagChange={add:picked.filter(name=>!value?.some(tag=>same(tag,name))),remove:value?.filter(name=>!has(name)) ?? []}
  return <form className="grid gap-3" onSubmit={event=>{
    event.preventDefault()
    if (value) save(change)
    else save((event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='remove' ? {add:[],remove:picked} : change)
  }}>
    <PopoverTitle><bdi>{title}</bdi></PopoverTitle>
    <Input aria-label={create ? 'Find or add a tag' : 'Find a tag'} placeholder={create ? 'Find or add a tag' : 'Find a tag'} maxLength={50} value={typed}
      onChange={event=>setTyped(event.target.value)} onKeyDown={event=>{
        if (event.key!=='Enter' || !term) return
        event.preventDefault()
        if (exact) use(exact)
        else if (fresh) use(term)
      }}/>
    {found.length>0 && <ul className={s.tagList} aria-label="Tags">{found.map(tag=><li key={tag}><label className={s.check}>
      <Checkbox checked={has(tag)} onCheckedChange={on=>toggle(tag,on)}/><bdi>{tag}</bdi></label></li>)}</ul>}
    {fresh && <Button variant="outline" className="justify-start" onClick={()=>use(term)}><Plus aria-hidden/><bdi className="truncate">Add “{term}”</bdi></Button>}
    {!found.length && !fresh && <p className="text-muted-foreground">{term.includes(',') ? 'A tag cannot contain a comma.' : term ? 'No tag has this name.' : create ? 'Type a name to add the first tag.' : 'This workspace has no tags yet. A team leader can add one.'}</p>}
    <div className="flex gap-2">{value ? <Button type="submit" disabled={!change.add.length && !change.remove.length}>Save tags</Button> : <>
      <Button type="submit" disabled={!picked.length}>Add</Button>
      <Button type="submit" variant="outline" value="remove" disabled={!picked.length}>Remove</Button></>}</div>
  </form>
}

export function TagNames({tags}:{tags:string[]}) {
  return tags.map(tag=><span key={tag} className="badge normal-case!"><Tag size={11} aria-hidden/><bdi>{tag}</bdi></span>)
}
