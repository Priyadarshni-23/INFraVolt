import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

test('Login background: uses the supplied power-line image and green visual copy', () => {
  const cssPath = path.resolve(__dirname, '../components/common/Auth.css')
  const cssContent = fs.readFileSync(cssPath, 'utf8')
  const imagePath = path.resolve(__dirname, '../assets/high-voltage-power-line-in-a-field-at-sunset.webp')

  // 1. Must use the supplied power-line image rather than remote stock images.
  assert.ok(!cssContent.includes('photo-1473341304170-971dccb5ac1e'), 'Must not use the old dark photo-1473341304170')
  assert.ok(!cssContent.includes('photo-1554232694-9dd600917c84'), 'Must not use the previous login photograph')
  assert.ok(!cssContent.includes('photo-1509391366360-2e959784a276'), 'Must not use the solar panel photograph')
  assert.ok(cssContent.includes('.login-visual'), '.login-visual class must be present')
  assert.ok(cssContent.includes("url('../../assets/high-voltage-power-line-in-a-field-at-sunset.webp')"), 'Must use the supplied power-line photograph')
  assert.ok(fs.existsSync(imagePath), 'Supplied power-line image asset must exist')

  // 2. Must remove heavy dark overlay (>= 0.70 opacity) and use subtle overlay
  const overlayBlock = cssContent.slice(cssContent.indexOf('.login-visual__overlay'), cssContent.indexOf('.login-visual__content'))
  assert.ok(!overlayBlock.includes('0.72'), 'Heavy 0.72 dark overlay must be removed')
  assert.ok(!overlayBlock.includes('0.82'), 'Heavy 0.82 dark overlay must be removed')
  assert.ok(!overlayBlock.includes('0.92'), 'Heavy 0.92 dark overlay must be removed')

  // 3. Must have subtle overlay and readability enhancement
  assert.ok(cssContent.includes('.login-visual__overlay'), '.login-visual__overlay must be present')
  assert.ok(cssContent.includes('text-shadow'), 'Text shadow or subtle contrast treatment must be present')
  assert.ok(cssContent.includes('.login-visual__body h1') && cssContent.includes('color: #29483b;'), 'Login visual heading should use green text')

  // 4. Split screen layout preserved
  assert.ok(cssContent.includes('grid-template-columns: 1.05fr 0.95fr'), 'Split-screen layout must remain intact')
})
