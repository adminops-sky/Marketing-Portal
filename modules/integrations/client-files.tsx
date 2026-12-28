import { Suspense } from 'react'
import { TablePanel } from '@/components/data-table'
import { Empty } from '@/components/fields'
import { tableState } from '@/lib/table-state'
import type { requireWorkspace } from '@/modules/workspace/session'
import { fileAccess, FileRows, FileUpload, getFiles } from './assets-view'

type Context = Awaited<ReturnType<typeof requireWorkspace>>

/** The Files tab of a client. `path` is the address of that tab. */
export async function ClientFiles({ctx,client,path}:{ctx:Context;client:string;path:string}) {
  if (!ctx.features.includes('assets')) return <section className="panel">
    <Empty title="Files are closed for you">Ask an administrator to open the Files section for you.</Empty></section>
  const access=fileAccess(ctx,client)
  const table={...tableState(path,{},{sort:'-created_at'}),size:100}
  return <>
    <FileUpload {...access}/>
    <TablePanel id="client-files" label="Client files">
      <Suspense fallback={<p className="p-4 text-sm" role="status">Loading files…</p>}>
        <FileRows files={getFiles(ctx,table,{client})} table={table} access={access}
          empty={<Empty title="No files yet">{access.canEdit ? 'Upload the first file of this client. Everyone who works for the client can open it.' : 'Files of this client will appear here.'}</Empty>}/>
      </Suspense>
    </TablePanel>
  </>
}
