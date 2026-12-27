'use client'

import { useTransition } from 'react'
import { FileText, Paperclip } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { maxAssetBytes } from '@/modules/integrations/file-format'
import { ConfirmAction } from '@/modules/workspace/record-controls'
import { saved, useActionError } from './feedback'
import { addLeadFile, removeLeadFile } from './file-actions'
import { displayTime, type Lead } from './journey'
import s from './sales.module.css'
import r from './record.module.css'

/** Files that only people who can open this lead can see. */
export function LeadFiles({wid,lead,zone,edit,leads,storage}:{wid:string;lead:Lead;zone?:string;edit:boolean;leads:boolean;storage:boolean}) {
  const [pending,start]=useTransition()
  const [error,report]=useActionError()
  const files=lead.files ?? []
  const run=(work:()=>Promise<string|null>,done:string)=>start(async()=>{
    report()
    const problem=await work().catch(()=>'Could not reach the server. Check your connection and try again.')
    if (problem) report(problem)
    else saved(done)
  })
  function add(file?:File) {
    if (!file) return
    if (file.size>maxAssetBytes) return report('This file is larger than 3 MB. Choose a smaller one.')
    const form=new FormData()
    form.set('file',file)
    run(()=>addLeadFile(wid,lead.id,form),'File added.')
  }
  return <>
    {!storage ? <p className={r.hint}>File storage is not set up yet, so files cannot be added or opened.</p> : edit && <div className={s.actions}>
      <label className={buttonVariants({variant:'outline'})} data-slot="button" aria-disabled={pending || undefined}><Paperclip aria-hidden/>{pending ? 'Working…' : 'Add a file'}
        <input type="file" className="sr-only" aria-describedby="lead-file-types" disabled={pending} accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={event=>{ add(event.target.files?.[0]);event.target.value='' }}/></label>
      <small id="lead-file-types">JPG, PNG, WebP or PDF, up to 3 MB</small></div>}
    {error && <p role="alert" className="action-error">{error}</p>}
    {files.length ? <ul className={r.files}>{files.map(file=><li key={file.id}>
      <FileText size={18} aria-hidden/>
      <div>{storage ? <a href={`/w/${wid}/crm/files/${file.id}`}><bdi>{file.name}</bdi></a> : <strong><bdi>{file.name}</bdi></strong>}
        <small>{Math.ceil(file.bytes/1024).toLocaleString('en-GB')} KB, added by <bdi>{file.by}</bdi> on {displayTime(file.at,zone)}</small></div>
      {edit && (file.mine || leads) && <ConfirmAction label="Remove" title="Remove file" accessibleLabel={'Remove '+file.name} disabled={pending} size="sm" variant="ghost"
        description={<>Permanently remove <strong><bdi>{file.name}</bdi></strong>? Nobody can open it afterwards. The history keeps its name.</>}
        onConfirm={()=>run(()=>removeLeadFile(wid,file.id),'File removed.')}/>}
    </li>)}</ul> : <p className={r.quietText}>No files yet. {edit && storage ? 'Add an ID, a contract or a photo to keep it with this lead.' : ''}</p>}
    <p className={r.quietText}>Only people who can open this lead and see its contact details can open these files.</p>
  </>
}
