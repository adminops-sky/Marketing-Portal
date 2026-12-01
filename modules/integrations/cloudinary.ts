import 'server-only'
import { v2 as cloudinary } from 'cloudinary'
import { cloudObjectId, type AssetFormat } from './file-format'

export function cloudinaryConfig() {
  const cloud_name = process.env.CLOUDINARY_CLOUD_NAME
  const api_key = process.env.CLOUDINARY_API_KEY
  const api_secret = process.env.CLOUDINARY_API_SECRET
  return cloud_name && api_key && api_secret && /^[a-zA-Z0-9_-]+$/.test(cloud_name) ? { cloud_name,api_key,api_secret } : null
}

export async function uploadWorkspaceAsset(workspace: string, asset: string, content: Buffer, format: AssetFormat) {
  const config = cloudinaryConfig()
  if (!config) throw new Error('Object storage is not configured')
  cloudinary.config({...config,secure:true})
  const publicId = cloudObjectId(workspace,asset)
  const result = await new Promise<{public_id:string;format:string}>((resolve,reject) => {
    const stream = cloudinary.uploader.upload_stream({
      public_id:publicId, resource_type:'image', type:'authenticated', overwrite:false, backup:false, format,
      use_filename:false, unique_filename:false, timeout:20000,
    },(error,data) => {
      if (error || !data || data.public_id!==publicId || data.format!==format) {
        reject(new Error('Object storage did not confirm the asset'))
      } else {
        resolve(data)
      }
    })
    stream.on('error', () => reject(new Error('Asset upload interrupted')))
    stream.end(content)
  })
  return result.public_id
}

export async function removeWorkspaceAssetObject(workspace: string, revision: string) {
  const config = cloudinaryConfig()
  if (!config) throw new Error('Object storage is not configured')
  cloudinary.config({ ...config, secure:true })
  const options = {resource_type:'image' as const,type:'authenticated',invalidate:true,timeout:8000}
  const result = await cloudinary.uploader.destroy(cloudObjectId(workspace,revision),options)
  if (result?.result !== 'ok' && result?.result !== 'not found') {
    throw new Error('Object storage did not confirm the removal')
  }
}

export function signedAssetDownload(workspace: string, asset: string, format: AssetFormat) {
  const config = cloudinaryConfig()
  if (!config) return null
  cloudinary.config({...config,secure:true})
  return cloudinary.utils.private_download_url(cloudObjectId(workspace,asset),format,{
    resource_type:'image',type:'authenticated',expires_at:Math.floor(Date.now()/1000)+120,attachment:true,
  })
}
