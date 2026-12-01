import sharp from 'sharp'

export async function prepareProfilePhoto(bytes: Buffer) {
  const standard = await sharp(bytes, { limitInputPixels: 40_000_000, failOn: 'error' })
    .autoOrient()
    .resize(320, 320, { fit: 'cover' })
    .webp({ quality: 84 })
    .toBuffer()
  const thumbnail = await sharp(standard).resize(96, 96).webp({ quality: 80 }).toBuffer()
  return { standard, thumbnail }
}
