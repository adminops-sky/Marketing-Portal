export type AssetFormat = 'jpg' | 'png' | 'webp' | 'pdf'
export const maxAssetBytes = 3 * 1024 * 1024

export function detectFileFormat(content: Uint8Array, mime: string): AssetFormat | null {
  const starts = (signature: number[], offset = 0) => signature.every((byte, index) => content[offset + index] === byte)
  if (content.length < 12 || content.length > maxAssetBytes) return null
  if (mime === 'image/jpeg' && starts([0xff,0xd8,0xff])) return 'jpg'
  if (mime === 'image/png' && starts([137,80,78,71,13,10,26,10])) return 'png'
  if (mime === 'image/webp' && starts([82,73,70,70]) && starts([87,69,66,80],8)) return 'webp'
  if (mime === 'application/pdf' && starts([37,80,68,70,45])) return 'pdf'
  return null
}

export function cloudObjectId(workspace: string, asset: string) {
  return 'jupiter/'+workspace+'/'+asset
}
