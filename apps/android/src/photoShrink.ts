import type { PhotoInput } from '@shop/data'

/*
 * Makes a picture from the camera or the gallery small enough to keep in the
 * shop's data: the long side at most `longSide` pixels, as a JPEG (or a PNG
 * when it must keep clear edges, like a logo).
 */
export async function shrinkPicture(file: Blob, longSide = 480, mime: 'image/jpeg' | 'image/png' = 'image/jpeg', quality = 0.72): Promise<PhotoInput> {
  const url = URL.createObjectURL(file)
  try {
    const image = await new Promise<HTMLImageElement>((done, failed) => {
      const img = new Image()
      img.onload = () => done(img)
      img.onerror = () => failed(new Error('The photo could not be read. Take it again.'))
      img.src = url
    })
    const scale = Math.min(1, longSide / Math.max(image.naturalWidth, image.naturalHeight, 1))
    const width = Math.max(1, Math.round(image.naturalWidth * scale))
    const height = Math.max(1, Math.round(image.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const pen = canvas.getContext('2d')
    if (!pen) throw new Error('The photo could not be read. Take it again.')
    if (mime === 'image/jpeg') { pen.fillStyle = '#ffffff'; pen.fillRect(0, 0, width, height) }
    pen.drawImage(image, 0, 0, width, height)
    const data = canvas.toDataURL(mime, quality).split(',')[1] ?? ''
    return { mime, data, width, height }
  } finally {
    URL.revokeObjectURL(url)
  }
}
