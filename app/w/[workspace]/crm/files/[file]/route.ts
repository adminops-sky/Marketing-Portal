import { notFound } from 'next/navigation'
import { z } from 'zod'
import { rateLimited } from '@/lib/http-errors'
import { signedAssetDownload } from '@/modules/integrations/cloudinary'
import { requireWorkspace } from '@/modules/workspace/session'

/** One file of a lead. The database checks that this person may see the lead and its contact details. */
export async function GET(_:Request,{params}:{params:Promise<{workspace:string;file:string}>}) {
  const {workspace,file}=await params
  if (!z.uuid().safeParse(file).success) notFound()
  const {db}=await requireWorkspace(workspace)
  const {data,error}=await db.rpc('crm_file',{wid:workspace,cmd:{kind:'open',file}})
  if (error?.code==='PT429') return rateLimited()
  if (error?.code==='42501') notFound()
  const format=z.enum(['jpg','png','webp','pdf']).safeParse(data?.format)
  if (error || !data || !format.success) return new Response('Download unavailable',{status:503})
  const url=signedAssetDownload(workspace,data.file,format.data)
  if (!url) return new Response('File storage is not set up',{status:503})
  return new Response(null,{status:302,headers:{Location:url,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}})
}
