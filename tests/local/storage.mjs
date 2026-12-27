// Stands in for Cloudinary on the test site and in the browser tests. Files stay in this process and are gone when it stops.
import { Readable } from 'node:stream'
import sharp from 'sharp'

export const storageEnv=port=>({CLOUDINARY_CLOUD_NAME:'local',CLOUDINARY_API_KEY:'local',CLOUDINARY_API_SECRET:'local',
  CLOUDINARY_URL:`cloudinary://local:local@local?upload_prefix=http://127.0.0.1:${port}`})
const files=new Map()

/** Answers the three calls the portal makes, and leaves every other address to the caller. */
export async function storage(req,res) {
  const url=new URL(req.url,'http://127.0.0.1')
  const action=url.pathname.match(/^\/v1_1\/local\/image\/(upload|destroy|download)$/)?.[1]
  if (!action) return false
  const send=(data,status=200)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(data))
  if (action==='download') {
    const file=files.get(url.searchParams.get('public_id'))
    if (!file) return send({message:'This demo file has no content. Files you add yourself can be opened.'},404),true
    res.writeHead(200,{'content-type':file.type,'content-disposition':'attachment; filename="file.'+file.format+'"'}).end(file.content)
    return true
  }
  const form=await new Request(url,{method:'POST',headers:req.headers,body:Readable.toWeb(req),duplex:'half'}).formData()
  const id=form.get('public_id')
  if (action==='destroy') send({result:files.delete(id) ? 'ok' : 'not found'})
  else {
    const format=form.get('format')
    const content=Buffer.from(await form.get('file').arrayBuffer())
    files.set(id,{format,type:format==='pdf' ? 'application/pdf' : 'image/'+format.replace('jpg','jpeg'),content})
    // The portal checks the size of a stored profile photo.
    const {width,height}=format==='pdf' ? {} : await sharp(content).metadata().catch(()=>({}))
    send({public_id:id,format,type:form.get('type'),width,height})
  }
  return true
}
