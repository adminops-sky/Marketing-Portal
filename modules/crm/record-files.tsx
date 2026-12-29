'use client'

import { useRef, useTransition } from 'react'
import { FileText, Paperclip } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { formatPortalTime } from '@/lib/portal-time'
import { maxAssetBytes } from '@/modules/integrations/file-format'
import { ConfirmAction } from '@/modules/workspace/record-controls'
import { saved, useActionError } from './feedback'
import { addLeadFile, removeLeadFile } from './file-actions'
import { displayTime, type Lead, type LeadFile } from './journey'
import s from './sales.module.css'
import r from './record.module.css'

type Change = Promise<string|null>

/** Runs one change at a time and says how it ended. */
export function useChange() {
  const [pending,start]=useTransition()
  const [error,report]=useActionError()
  const run=(work:()=>Change,done:string,after?:()=>void)=>start(async()=>{
    report()
    // The browser reports a server that it cannot reach as a TypeError. Everything else is a right that was taken away, or a fault.
    const problem=await work().catch(cause=>cause instanceof TypeError ? 'Could not reach the server. Check your connection and try again.'
      : 'This did not work. Refresh the page to check your access, then try again.')
    if (problem) return report(problem)
    after?.()
    saved(done)
  })
  return {pending,error,report,run}
}

/** The files of a lead or of a task. `manages` may remove what others added, `kept` says what stays after that. */
export function RecordFiles({files,href,edit,manages,storage,zone,add,remove,hint,kept,note}:{
  files:LeadFile[];href:string;edit:boolean;manages:boolean;storage:boolean;zone?:string
  add:(form:FormData)=>Change;remove:(file:string)=>Change;hint?:string;kept?:string;note:string
}) {
  const {pending,error,report,run}=useChange(), end=useRef<HTMLParagraphElement>(null)
  // The button that was pressed is off while it works, or gone, so the focus would start again at the top of the page.
  const stay=()=>end.current?.focus()
  function upload(file?:File) {
    if (!file) return
    if (file.size>maxAssetBytes) return report('This file is larger than 3 MB. Choose a smaller one.')
    const form=new FormData()
    form.set('file',file)
    run(()=>add(form),'File added.',stay)
  }
  return <>
    {!storage ? <p className={r.hint}>File storage is not set up yet, so files cannot be added or opened.</p> : edit && <div className={s.actions}>
      <label className={buttonVariants({variant:'outline'})+' '+r.upload} data-slot="button" aria-disabled={pending || undefined}><Paperclip aria-hidden/>{pending ? 'Working…' : 'Add a file'}
        <input type="file" className="sr-only" aria-describedby="file-types" disabled={pending} accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={event=>{ upload(event.target.files?.[0]);event.target.value='' }}/></label>
      <small id="file-types">JPG, PNG, WebP or PDF, up to 3 MB</small></div>}
    {error && <p role="alert" className="action-error">{error}</p>}
    {files.length ? <ul className={r.files}>{files.map(file=><li key={file.id}>
      <FileText size={18} aria-hidden/>
      <div>{storage ? <a href={href+file.id}><bdi>{file.name}</bdi></a> : <strong><bdi>{file.name}</bdi></strong>}
        <small>{Math.ceil(file.bytes/1024).toLocaleString('en-GB')} KB, added by <bdi>{file.by}</bdi> on {zone ? displayTime(file.at,zone) : formatPortalTime(file.at)}</small></div>
      {edit && (file.mine || manages) && <ConfirmAction label="Remove" title="Remove file" accessibleLabel={'Remove '+file.name} disabled={pending} size="sm" variant="ghost"
        description={<>Permanently remove <strong><bdi>{file.name}</bdi></strong>? Nobody can open it afterwards. {kept}</>}
        onConfirm={()=>run(()=>remove(file.id),'File removed.',stay)}/>}
    </li>)}</ul> : <p className={r.quietText}>No files yet. {edit && storage && hint}</p>}
    <p ref={end} tabIndex={-1} className={r.quietText}>{note}</p>
  </>
}

/** Files that only people who can open this lead can see. */
export function LeadFiles({wid,lead,zone,edit,leads,storage}:{wid:string;lead:Lead;zone:string;edit:boolean;leads:boolean;storage:boolean}) {
  return <RecordFiles {...{zone,edit,storage}} files={lead.files ?? []} href={`/w/${wid}/crm/files/`} manages={leads}
    add={form=>addLeadFile(wid,lead.id,form)} remove={file=>removeLeadFile(wid,file)}
    hint="Add an ID, a contract or a photo to keep it with this lead." kept="The history keeps its name."
    note="Only people who can open this lead and see its contact details can open these files."/>
}
