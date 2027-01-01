import assert from 'node:assert/strict'
import sharp from 'sharp'
import { denoiseTileStarts, applyDenoise } from '../src/main/engine/denoise'
import { renderRaw, sharpenSigma } from '../src/main/engine/process'
import { NEUTRAL_EDITS, sanitizeEdits } from '../src/shared/types'

async function main(): Promise<void> {
  const starts = denoiseTileStarts(1200)
  assert.equal(starts[0], 0)
  assert.equal(starts[starts.length - 1], 1200 - 512)
  assert.ok(starts.length >= 2)

  const old = sanitizeEdits({ sharpen: 40 })
  assert.equal(old.sharpenRadius, 40)
  assert.equal(old.sharpenMask, 35)
  assert.equal(old.denoise, 0)
  const saved = sanitizeEdits({ denoise: 70, sharpen: 30, sharpenMask: 80 })
  assert.equal(saved.denoise, 70)
  assert.equal(saved.sharpenMask, 80)

  assert.ok(sharpenSigma(2000, 1500, 80) > sharpenSigma(2000, 1500, 10))

  const width = 96
  const height = 64
  const flat = Buffer.alloc(width * height * 3, 180)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const n = ((x * 3 + y * 5) % 9) - 4
      const i = (y * width + x) * 3
      flat[i] = 180 + n
      flat[i + 1] = 180 + n
      flat[i + 2] = 180 + n
    }
  }
  for (let y = 8; y < 56; y += 1) {
    for (let x = 48; x < 52; x += 1) {
      const i = (y * width + x) * 3
      flat[i] = 20
      flat[i + 1] = 20
      flat[i + 2] = 20
    }
  }
  const decoded = { data: flat, width, height, fullWidth: width, fullHeight: height, developedFrom: 'raster' as const }
  const plain = await renderRaw(decoded, { ...NEUTRAL_EDITS, sharpen: 0 })
  const soft = await renderRaw(decoded, { ...NEUTRAL_EDITS, sharpen: 80, sharpenMask: 0 })
  const masked = await renderRaw(decoded, { ...NEUTRAL_EDITS, sharpen: 80, sharpenMask: 100 })
  let flatSoft = 0
  let flatMasked = 0
  for (let y = 12; y < 52; y += 1) {
    for (let x = 4; x < 20; x += 1) {
      const i = (y * width + x) * 3
      flatSoft += Math.abs(soft.data[i] - plain.data[i])
      flatMasked += Math.abs(masked.data[i] - plain.data[i])
    }
  }
  assert.ok(flatMasked < flatSoft, `Maskierung schützt glatte Flächen (${flatMasked} vs ${flatSoft})`)

  const noisy = Buffer.from(flat)
  for (let i = 0; i < noisy.length; i += 1) noisy[i] = Math.max(0, Math.min(255, noisy[i] + ((i * 13) % 17) - 8))
  const t0 = Date.now()
  const cleaned = await applyDenoise(noisy, width, height, 100, 'test')
  assert.equal(cleaned.length, noisy.length)
  const half = await applyDenoise(noisy, width, height, 50, 'test')
  let diff = 0
  for (let i = 0; i < noisy.length; i += 1) diff += Math.abs(half[i] - Math.round((noisy[i] + cleaned[i]) / 2))
  assert.ok(diff / noisy.length < 1.2, 'Stärke 50 mischt Original und Ergebnis')
  console.log(`Entrauschen ${width}×${height} in ${Date.now() - t0} ms`)

  const jpeg = await sharp(cleaned, { raw: { width, height, channels: 3 } }).jpeg().toBuffer()
  assert.ok(jpeg.length > 100)
  console.log('Entrauschen und Schärfen: ok')
}

void main()
