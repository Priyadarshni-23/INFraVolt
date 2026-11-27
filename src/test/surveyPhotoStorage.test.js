import test from 'node:test'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import {
  compressSurveyPhoto,
  getEmbeddedSurveyPhotoBytes,
  isSafeSurveyPhotoDataUrl,
  MAX_INPUT_SURVEY_PHOTO_BYTES,
} from '../portals/components/surveyPhotoStorage.js'

test('embedded survey photos accept only base64 JPEG data URLs', () => {
  assert.equal(isSafeSurveyPhotoDataUrl('data:image/jpeg;base64,SGVsbG8='), true)
  assert.equal(isSafeSurveyPhotoDataUrl('https://example.com/photo.jpg'), false)
  assert.equal(isSafeSurveyPhotoDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false)
  assert.equal(isSafeSurveyPhotoDataUrl('data:image/jpeg;base64,not base64'), false)
})

test('embedded photo size is derived from the validated base64 data', () => {
  assert.equal(getEmbeddedSurveyPhotoBytes({ dataUrl: 'data:image/jpeg;base64,SGVsbG8=' }), 5)
  assert.equal(getEmbeddedSurveyPhotoBytes({ dataUrl: 'data:text/plain;base64,SGVsbG8=' }), 0)
  assert.equal(getEmbeddedSurveyPhotoBytes({ dataUrl: 'data:image/jpeg;base64,SGVsbG8=', fileSize: 1 }), 5)
})

test('photo compression rejects unsupported and oversized source files', async () => {
  await assert.rejects(compressSurveyPhoto({ type: 'image/svg+xml', size: 10 }), /Choose a JPG, PNG, or WebP/)
  await assert.rejects(
    compressSurveyPhoto({ type: 'image/jpeg', size: MAX_INPUT_SURVEY_PHOTO_BYTES + 1 }),
    /15MB input limit/,
  )
})

test('photo compression encodes a JPEG and releases its bitmap', async () => {
  const originalCreateImageBitmap = globalThis.createImageBitmap
  const originalDocument = globalThis.document
  const originalFileReader = globalThis.FileReader
  let bitmapClosed = false

  globalThis.createImageBitmap = async () => ({
    width: 1200,
    height: 800,
    close() {
      bitmapClosed = true
    },
  })
  globalThis.document = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {} }),
        toBlob(callback, type) {
          callback(new Blob(['photo'], { type }))
        },
      }
    },
  }
  globalThis.FileReader = class {
    readAsDataURL(blob) {
      blob.arrayBuffer().then((buffer) => {
        this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`
        this.onload()
      }).catch((error) => {
        this.error = error
        this.onerror()
      })
    }
  }

  try {
    const result = await compressSurveyPhoto({ type: 'image/png', size: 10 })
    assert.equal(result.dataUrl, 'data:image/jpeg;base64,cGhvdG8=')
    assert.equal(result.mimeType, 'image/jpeg')
    assert.equal(result.fileSize, 5)
    assert.equal(bitmapClosed, true)
  } finally {
    if (originalCreateImageBitmap === undefined) delete globalThis.createImageBitmap
    else globalThis.createImageBitmap = originalCreateImageBitmap
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
    if (originalFileReader === undefined) delete globalThis.FileReader
    else globalThis.FileReader = originalFileReader
  }
})
