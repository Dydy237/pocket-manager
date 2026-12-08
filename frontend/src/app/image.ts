// Réduit une photo dans le navigateur avant envoi (1600 px, JPEG) : l'envoi reste léger sur un réseau mobile
// et sous la limite de taille du serveur. Le serveur ré-encode de toute façon chaque image.

export async function shrinkPhoto(file: File, maxSide = 1600, quality = 0.85): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Choisissez une photo JPEG, PNG ou WebP.')
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('Cette photo ne s’ouvre pas. Essayez-en une autre.')
  }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', quality))
  if (!blob) throw new Error('Cette photo ne s’ouvre pas. Essayez-en une autre.')
  return blob
}
