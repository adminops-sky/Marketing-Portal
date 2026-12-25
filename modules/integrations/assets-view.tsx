import { Pagination } from '@/components/pagination'
import { directoryPage } from '@/modules/workspace/data'
import { formatPortalTime } from '@/lib/portal-time'
import { ChevronDown, Download, FileUp, Upload } from 'lucide-react'
import { Empty } from '@/components/fields'
import { Submit } from '@/components/submit'
import { PageHeading } from '@/components/page-heading'
import { buttonVariants } from '@/components/ui/button'
import { taskManagers } from '@/modules/workspace/contracts'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { DeleteRecordDialog } from '@/modules/workspace/record-controls'
import type { requireWorkspace } from '@/modules/workspace/session'
import { cloudinaryConfig } from './cloudinary'
import { deleteAsset, replaceAsset, storeAsset } from './assets-actions'
import styles from './assets.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
const formats = 'image/jpeg,image/png,image/webp,application/pdf'

function FileField({ id, label }: { id: string; label: string }) {
  return <div className={styles.fileField}>
    <label className="field" htmlFor={id}>{label}</label>
    <input id={id} type="file" name="file" required accept={formats} aria-describedby={id+'-formats'}/>
    <small id={id+'-formats'}>JPG, PNG, WebP, or PDF up to 3 MB</small>
  </div>
}

async function getFiles(ctx:Context,page:unknown) {
  const rows = () => ctx.db.from('workspace_assets')
  const filters = { workspace_id:ctx.workspace.id, state:'ready' }
  let needsMigration=false
  const result=await directoryPage(page,100,'workspace files',async(from,to)=>{
    const current=await rows().select('id,object_name,byte_size,created_at,object_revision').match(filters)
      .order('created_at',{ascending:false}).order('id').range(from,to)
    if (!current.error || !['42703','PGRST204'].includes(current.error.code)) return current
    needsMigration=true
    const legacy=await rows().select('id,object_name,byte_size,created_at').match(filters)
      .order('created_at',{ascending:false}).order('id').range(from,to)
    return {error:legacy.error,data:legacy.data?.map(row=>({...row,object_revision:null}))??null}
  })
  return {...result,needsMigration}
}

export async function Assets({ctx,page:requested}:{ctx:Context;page?:unknown}) {
  const workspace = ctx.workspace.id
  const enabled = Boolean(cloudinaryConfig())
  const canEdit = enabled && ctx.sectionLevels.assets !== 'view' && taskManagers.includes(ctx.role)
  const canDelete = canEdit && ctx.sectionLevels.assets === 'full'
  const { rows, needsMigration, page, hasNext } = await getFiles(ctx,requested)

  return <>
    <PageHeading title="Files" description="Upload and manage private workspace files."/>
    {!enabled && <div className="notice warning">Cloudinary needs server credentials before file uploads and downloads are available.</div>}
    {canEdit && <>
      {needsMigration && <div className="notice warning" role="status">Apply the latest database migration to replace or delete files.</div>}
      <details className="panel create-panel asset-upload">
        <summary><Upload size={16} aria-hidden="true"/>Upload a file<ChevronDown className="asset-upload-chevron" size={16} aria-hidden="true"/></summary>
        <form className={styles.uploadForm} action={storeAsset.bind(null,workspace)}>
          <FileField id="workspace-file" label="Workspace file"/>
          <div className="form-actions"><Submit>Upload file</Submit></div>
        </form>
      </details>
    </>}
    <section id="file-list" className={'panel table-panel history '+styles.files} aria-label="Workspace files">
      {rows.length ? <table><thead><tr><th scope="col">File</th><th className={styles.wide} scope="col">Size</th>
        <th className={styles.wide} scope="col">Added</th>{enabled && <th className={styles.manage} scope="col">Actions</th>}</tr></thead>
        <tbody>{rows.map(row => {
          const revision = row.object_revision ?? row.id
          const size = Math.ceil(row.byte_size/1024).toLocaleString()+' KB'
          const added = formatPortalTime(row.created_at)
          return <tr key={row.id}>
            <th scope="row"><bdi>{row.object_name}</bdi><small className={styles.mobile}>{size} · <time dateTime={row.created_at}>{added}</time></small></th>
            <td className={styles.wide}>{size}</td><td className={styles.wide}><time dateTime={row.created_at}>{added}</time></td>
            {enabled && <td className={styles.manage}><div className={styles.actions}>
              <a className={buttonVariants({variant:'ghost',size:'lg'})} aria-label={'Download '+row.object_name}
                href={'/w/'+workspace+'/assets/'+row.id+'/download'}><Download aria-hidden="true"/> Download</a>
              {canEdit && !needsMigration && <DetailSheet title="Replace file" description={row.object_name}
                accessibleLabel={'Replace '+row.object_name} label={<><FileUp aria-hidden="true"/>Replace</>} triggerVariant="ghost">
                <form className="form-grid single" action={replaceAsset.bind(null,workspace,row.id,revision)}>
                  <FileField id={'replacement-'+row.id} label="New file"/>
                  <p className={styles.replacementHint}>Existing workspace links will open the replacement.</p>
                  <div className="form-actions"><Submit>Replace file</Submit></div>
                </form>
              </DetailSheet>}
              {canDelete && !needsMigration && <DeleteRecordDialog kind="file" name={row.object_name}
                action={deleteAsset.bind(null,workspace,row.id,revision)}/>}
            </div></td>}
          </tr>
        })}</tbody>
      </table> : <Empty title="No files in this workspace">{canEdit ? 'Upload a file to make it available here.' : 'Files shared with this workspace will appear here.'}</Empty>}
    </section>
    {(page>1 || hasNext) && <Pagination label="File pages" page={page} hasNext={hasNext}
      href={n=>'/w/'+workspace+'/assets?page='+n+'#file-list'}/>}
  </>
}
