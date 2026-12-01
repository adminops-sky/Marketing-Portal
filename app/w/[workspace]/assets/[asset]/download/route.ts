import { notFound } from 'next/navigation'
import { z } from 'zod'
import { requireWorkspaceFeature } from '@/modules/workspace/session'
import { signedAssetDownload } from '@/modules/integrations/cloudinary'
import { rateLimited } from '@/lib/http-errors'

export async function GET(_:Request,{params}:{params:Promise<{workspace:string;asset:string}>}) {
  const {workspace,asset}=await params
  if (!z.uuid().safeParse(asset).success) notFound()
  const {db}=await requireWorkspaceFeature(workspace,'assets')
  const budget=await db.rpc('take_workspace_budget',{wid:workspace,operation_name:'download'})
  if (budget.error) return new Response('Download unavailable',{status:503})
  if (!budget.data) return rateLimited()
  const current=await db.from('workspace_assets').select('file_format,object_revision')
    .eq('workspace_id',workspace).eq('id',asset).eq('state','ready').maybeSingle()
  const {data,error}=['42703','PGRST204'].includes(current.error?.code ?? '')
    ? await db.from('workspace_assets').select('file_format')
      .eq('workspace_id',workspace).eq('id',asset).eq('state','ready').maybeSingle()
    : current
  if (error) return new Response('Download unavailable',{status:503})
  if (!data) notFound()
  const format=z.enum(['jpg','png','webp','pdf']).safeParse(data.file_format)
  if (!format.success) return new Response('File type unavailable',{status:422})
  const revision='object_revision' in data && typeof data.object_revision === 'string' ? data.object_revision : asset
  const url=signedAssetDownload(workspace,revision,format.data)
  if (!url) return new Response('Object storage unavailable',{status:503})
  return new Response(null,{status:302,headers:{Location:url,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}})
}
