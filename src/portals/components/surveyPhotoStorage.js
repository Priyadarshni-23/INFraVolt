export const MAX_SURVEY_PHOTOS = 15
export const MAX_EMBEDDED_SURVEY_PHOTO_BYTES = 400 * 1024
export const MAX_TOTAL_EMBEDDED_SURVEY_PHOTO_BYTES = 6 * 1024 * 1024
export const MAX_INPUT_SURVEY_PHOTO_BYTES = 15 * 1024 * 1024

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

export function isSafeSurveyPhotoDataUrl(value) {
  return typeof value === 'string'
    && !/[\r\n]/.test(value)
    && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
}

export function getEmbeddedSurveyPhotoBytes(photo) {
  if (!isSafeSurveyPhotoDataUrl(photo?.dataUrl)) return 0

  const base64 = photo.dataUrl.slice(photo.dataUrl.indexOf(',') + 1)
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  return Math.floor((base64.length * 3) / 4) - padding
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('The compressed photo could not be read.'))
    }
    reader.onerror = () => reject(reader.error || new Error('The compressed photo could not be read.'))
    reader.readAsDataURL(blob)
  })
}

function canvasToJpeg(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('The photo could not be compressed in this browser.'))
    }, 'image/jpeg', quality)
  })
}

export async function compressSurveyPhoto(file) {
  if (!ALLOWED_IMAGE_TYPES.has(file?.type)) {
    throw new Error('Choose a JPG, PNG, or WebP image.')
  }
  if (file.size > MAX_INPUT_SURVEY_PHOTO_BYTES) {
    throw new Error('The selected photo exceeds the 15MB input limit.')
  }
  if (typeof createImageBitmap !== 'function') {
    throw new Error('Photo compression is not supported by this browser.')
  }

  const bitmap = await createImageBitmap(file)
  try {
    for (const maxDimension of [1600, 1280, 1024, 800]) {
      const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Photo compression is not supported by this browser.')
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

      for (const quality of [0.82, 0.68, 0.54, 0.42]) {
        const blob = await canvasToJpeg(canvas, quality)
        if (blob.size <= MAX_EMBEDDED_SURVEY_PHOTO_BYTES) {
          return {
            dataUrl: await blobToDataUrl(blob),
            fileSize: blob.size,
            mimeType: 'image/jpeg',
          }
        }
      }
    }
  } finally {
    bitmap.close?.()
  }

  throw new Error('This photo is still too large after compression. Choose a smaller image.')
}
