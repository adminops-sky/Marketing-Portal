import { Suspense, type ReactNode } from 'react'
import { BulkBar } from '@/components/bulk-actions'
import { bulkLoading, DataTable, TableFilters, TablePanel, TableSearch, type Column } from '@/components/data-table'
import { LoadFailure } from '@/components/load-failure'
import { tableState, type TableState } from '@/lib/table-state'
import { clientChoices, type ClientChoice } from '@/modules/workspace/client-data'
import { directoryPage, missingColumn, namePattern, ordering } from '@/modules/workspace/data'
import { directoryFilters, type DirectoryQuery } from '@/modules/workspace/directory-filters'
import directoryStyles from '@/modules/workspace/directory.module.css'
import { workspaceViewPath } from '@/modules/workspace/navigation'
import { formatPortalTime } from '@/lib/portal-time'
import Link from 'next/link'
import { ChevronDown, Download, FileUp, Upload } from 'lucide-react'
import { Empty } from '@/components/fields'
import { Submit } from '@/components/submit'
import { PageHeading } from '@/components/page-heading'
import { buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { taskManagers } from '@/modules/workspace/contracts'
import { DetailSheet } from '@/modules/workspace/detail-sheet'
import { DeleteRecordDialog } from '@/modules/workspace/record-controls'
import type { requireWorkspace } from '@/modules/workspace/session'
import { cloudinaryConfig } from './cloudinary'
import { deleteAsset, deleteAssets, replaceAsset, storeAsset } from './assets-actions'
import styles from './assets.module.css'

type Context = Awaited<ReturnType<typeof requireWorkspace>>
const formats = 'image/jpeg,image/png,image/webp,application/pdf'

function FileField({ id, label }: { id: string; label: string }) {
  return <div className={styles.fileField}>
    <label className="field" htmlFor={id}>{label}</label>
    <Input id={id} type="file" name="file" required accept={formats} aria-describedby={id+'-formats'}/>
    <small id={id+'-formats'}>JPG, PNG, WebP, or PDF up to 3 MB</small>
  </div>
}

type File={id:string;object_name:string;byte_size:number;created_at:string;object_revision:string|null;client_id:string|null}
/** The database leaves out the files of clients that this person cannot open. */
export async function getFiles(ctx:Context,{page,size,sort}:Pick<TableState,'page'|'size'|'sort'>,{term,client}:{term?:string;client?:string}) {
  const columns='id,object_name,byte_size,created_at'
  const load=(selected:string)=>directoryPage<unknown>(page,size,(from,to)=>{
    const query=ctx.db.from('workspace_assets').select(selected,{count:'exact'}).match({workspace_id:ctx.workspace.id,state:'ready'})
    if (term) query.ilike('object_name',namePattern(term))
    if (client) query.eq('client_id',client)
    return query.order(...ordering(sort)).order('id').range(from,to)
  })
  const result=await load(columns+',object_revision,client_id')
  const needsMigration=missingColumn(result.error?.code)
  return {...(needsMigration ? await load(columns) : result),needsMigration}
}

/** What this person may do with files. With `client` they come back to that client's page, not to the Files page. */
export function fileAccess(ctx:Context,client:string|null) {
  const enabled = Boolean(cloudinaryConfig())
  const canEdit = enabled && ctx.sectionLevels.assets !== 'view' && taskManagers.includes(ctx.role)
  return {workspace:ctx.workspace.id,client,enabled,canEdit,canDelete:canEdit && ctx.sectionLevels.assets === 'full'}
}
type Access=ReturnType<typeof fileAccess> & {clients?:ClientChoice[]}

export function FileUpload({workspace,client,enabled,canEdit}:Access) {
  if (!enabled) return <div className="notice warning">Cloudinary needs server credentials before file uploads and downloads are available.</div>
  return canEdit && <details className="panel create-panel asset-upload">
    <summary><Upload size={16} aria-hidden="true"/>Upload a file<ChevronDown className="asset-upload-chevron" size={16} aria-hidden="true"/></summary>
    <form className={styles.uploadForm} action={storeAsset.bind(null,workspace,client)}>
      <FileField id="workspace-file" label={client ? 'Client file' : 'Workspace file'}/>
      <div className="form-actions"><Submit>Upload file</Submit></div>
    </form>
  </details>
}

export async function Assets({ctx,query}:{ctx:Context;query:DirectoryQuery}) {
  const {q}=directoryFilters(query)
  const table=tableState(workspaceViewPath(ctx.workspace.id,'assets'),query,{sorts:['object_name','byte_size','created_at'],sort:'-created_at',filters:{q}})
  const files=getFiles(ctx,table,{term:q})
  const access={...fileAccess(ctx,null),clients:await clientChoices(ctx)}

  return <>
    <PageHeading title="Files" description="Upload and manage private workspace files."/>
    <FileUpload {...access}/>
    <TablePanel fill id="file-list" label="Workspace files">
      <TableFilters label="Workspace files" table={table}><TableSearch label="File name" placeholder="Search by file name" value={q}/></TableFilters>
      <Suspense key={table.href({page:String(table.page)})} fallback={<DataTable label="Files" table={table} columns={fileColumns({...access,canEdit:false,canDelete:false})}
        bulk={access.canDelete ? bulkLoading : undefined}/>}>
        <FileRows files={files} table={table} access={access} empty={q ? <Empty title="No matching files">Try another name or clear the search.</Empty>
          : <Empty title="No files in this workspace">{access.canEdit ? 'Upload a file to make it available here.' : 'Files shared with this workspace will appear here.'}</Empty>}/>
      </Suspense>
    </TablePanel>
  </>
}

export async function FileRows({files,table,access,empty}:{files:ReturnType<typeof getFiles>;table:TableState;access:Access;empty:ReactNode}) {
  const {rows,total,page,error,needsMigration}=await files
  return <>
    {access.canEdit && needsMigration && <div className="notice warning" role="status">Apply the latest database migration to replace or delete files.</div>}
    {access.client && total>table.size && <p className="px-4 pt-3 text-sm text-muted-foreground">The latest {table.size} of {total} files.{' '}
      <Link className="quiet-link" href={workspaceViewPath(access.workspace,'assets')}>The Files page</Link> has all of them.</p>}
    <DataTable label="Files" table={{...table,page}} rows={rows as File[]} total={access.client ? undefined : total} empty={empty}
      failure={error && <LoadFailure what="Files" error={error} from="Workspace files"/>}
      bulk={access.canDelete && !needsMigration ? {noun:'file',rows:(rows as File[]).map(row=>({id:row.id,name:row.object_name,version:row.object_revision ?? row.id})),
        bar:<BulkBar actions={[{label:'Delete',done:'deleted',run:deleteAssets.bind(null,access.workspace),confirm:'This is permanent. Links to these files stop working.'}]}/>} : undefined}
      columns={fileColumns(needsMigration ? {...access,canEdit:false,canDelete:false} : access)}/>
  </>
}

function fileColumns({workspace,client,clients,enabled,canEdit,canDelete}:Access):Column<File>[] {
  const columns:Column<File>[]=[
    {label:'File',sort:'object_name',cell:({object_name:name})=><bdi>{name}</bdi>},
    ...(clients?.length ? [{label:'Client',cell:({client_id:id}:File)=>{
      const name=clients.find(item=>item.id===id)?.name
      return name ? <Link prefetch={false} href={workspaceViewPath(workspace,'accounts')+'?account='+id}><bdi>{name}</bdi></Link>
        : <span className="text-muted-foreground">{id ? 'Unavailable' : 'No client'}</span>
    }}] : []),
    {label:'Size',sort:'byte_size',cell:({byte_size:bytes})=>Math.ceil(bytes/1024).toLocaleString('en-GB')+' KB'},
    {label:'Added',sort:'created_at',cell:({created_at:at})=><time dateTime={at}>{formatPortalTime(at)}</time>},
    ...(enabled ? [{label:'Actions',corner:true,cell:(row:File)=>{
      const revision=row.object_revision ?? row.id
      return <div className={directoryStyles.actions}>
        <a className={buttonVariants({variant:'ghost',size:'lg'})} aria-label={'Download '+row.object_name}
          href={'/w/'+workspace+'/assets/'+row.id+'/download'}><Download aria-hidden="true"/> Download</a>
        {canEdit && <DetailSheet title="Replace file" description={row.object_name}
          accessibleLabel={'Replace '+row.object_name} label={<><FileUp aria-hidden="true"/>Replace</>} triggerVariant="ghost">
          <form className="form-grid single" action={replaceAsset.bind(null,workspace,client,row.id,revision)}>
            <FileField id={'replacement-'+row.id} label="New file"/>
            <p className={styles.replacementHint}>Existing workspace links will open the replacement.</p>
            <div className="form-actions"><Submit>Replace file</Submit></div>
          </form>
        </DetailSheet>}
        {canDelete && <DeleteRecordDialog kind="file" name={row.object_name} action={deleteAsset.bind(null,workspace,client,row.id,revision)}/>}
      </div>
    }}] : []),
  ]
  // The page of a client shows its latest files in one list, without a pager or another order.
  return client ? columns.map(column=>({...column,sort:undefined})) : columns
}
