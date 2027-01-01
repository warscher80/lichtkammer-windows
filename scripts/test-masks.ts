import assert from 'node:assert/strict'
import {
  applyMaskedAdjustments,
  detectSkyMask,
  featherMask,
  invertMask,
  rasterizeBrush,
  sanitizeMasks,
  upsampleMask
} from '../src/shared/masks'
import { cloneEdits, editKey, NEUTRAL_EDITS, sanitizeEdits, withMasks } from '../src/shared/types'
import { renderImage } from '../src/main/engine/process'
import { join } from 'node:path'
import sharp from 'sharp'

function testInvert(): void {
  const source = Uint8Array.from([0, 40, 255])
  assert.deepEqual(Array.from(invertMask(invertMask(source))), [0, 40, 255])
  assert.deepEqual(Array.from(invertMask(source)), [255, 215, 0])
}

function testUpsample(): void {
  const source = Uint8Array.from([0, 255, 0, 255])
  const up = upsampleMask(source, 2, 2, 4, 4)
  assert.equal(up.length, 16)
  assert.ok(up[0] < up[3])
  assert.ok(up[3] > 180)
}

function testBrush(): void {
  const painted = rasterizeBrush([{ mode: 'add', radius: 0.2, points: [{ x: 0.5, y: 0.5 }] }], 40, 40, 0)
  assert.ok(painted[20 * 40 + 20] > 200)
  assert.equal(painted[0], 0)
  const erased = rasterizeBrush(
    [
      { mode: 'add', radius: 0.2, points: [{ x: 0.5, y: 0.5 }] },
      { mode: 'erase', radius: 0.2, points: [{ x: 0.5, y: 0.5 }] }
    ],
    40,
    40,
    0
  )
  assert.ok(erased[20 * 40 + 20] < 40)
}

function testFeather(): void {
  const mask = new Uint8Array(32 * 32)
  for (let y = 0; y < 32; y += 1) {
    for (let x = 0; x < 16; x += 1) mask[y * 32 + x] = 255
  }
  const soft = featherMask(mask, 32, 32, 80)
  assert.ok(soft[16 * 32 + 16] > 0)
  assert.ok(soft[16 * 32 + 16] < 255)
}

function testComposite(): void {
  const pixels = Buffer.alloc(12, 20)
  const mask = Uint8Array.from([0, 255, 128, 0])
  const out = applyMaskedAdjustments(pixels, 2, 2, mask, {
    exposure: 1,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    temperature: 0,
    tint: 0,
    saturation: 0,
    clarity: 0,
    sharpen: 0
  })
  assert.equal(out[0], 20)
  assert.ok(out[3] > 20)
}

function testSkyHeuristic(): void {
  const width = 32
  const height = 32
  const rgb = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 3
      if (y < 12) {
        rgb[i] = 90
        rgb[i + 1] = 140
        rgb[i + 2] = 210
      } else {
        rgb[i] = 40
        rgb[i + 1] = 90
        rgb[i + 2] = 40
      }
    }
  }
  const sky = detectSkyMask(rgb, width, height)
  let top = 0
  let bottom = 0
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < width; x += 1) top += sky[y * width + x]
  }
  for (let y = 24; y < 32; y += 1) {
    for (let x = 0; x < width; x += 1) bottom += sky[y * width + x]
  }
  assert.ok(top > bottom * 3)
}

function testPersistence(): void {
  const masks = sanitizeMasks([
    {
      id: 'm1',
      kind: 'sky',
      name: 'Himmel',
      visible: true,
      overlay: true,
      feather: 30,
      adjustments: { exposure: 0.35, contrast: 10 },
      strokes: []
    }
  ])
  const edits = withMasks({ ...NEUTRAL_EDITS, exposure: 0.2 }, masks)
  const cloned = cloneEdits(edits)
  cloned.masks[0].adjustments.exposure = 0.1
  assert.equal(edits.masks[0].adjustments.exposure, 0.35)
  const roundTrip = JSON.parse(JSON.stringify(edits))
  const restored = sanitizeEdits(roundTrip)
  assert.equal(restored.masks[0].name, 'Himmel')
  assert.equal(restored.masks[0].adjustments.contrast, 10)
  assert.notEqual(editKey(edits), editKey({ ...edits, masks: [] }))
  const old = sanitizeEdits({ exposure: 0.2 })
  assert.equal(old.masks.length, 0)
  assert.equal(old.presetStrength, 100)
}

async function testRenderBrush(): Promise<void> {
  const sample = join(process.cwd(), 'beispiele', '04-kanu.jpg')
  const plain = await renderImage({ filePath: sample, edits: sanitizeEdits({}), maxEdge: 400, format: 'png', quality: 90 })
  const masked = await renderImage({
    filePath: sample,
    edits: sanitizeEdits({
      masks: [
        {
          id: 'b1',
          kind: 'brush',
          name: 'Pinsel',
          visible: true,
          overlay: false,
          feather: 0,
          adjustments: { exposure: 1.2, contrast: 0, highlights: 0, shadows: 0, temperature: 0, tint: 0, saturation: 0, clarity: 0, sharpen: 0 },
          strokes: [{ mode: 'add', radius: 0.25, points: [{ x: 0.5, y: 0.5 }] }]
        }
      ]
    }),
    maxEdge: 400,
    format: 'png',
    quality: 90,
    photoId: 'test-kanu'
  })
  const a = await sharp(plain.buffer).raw().toBuffer()
  const b = await sharp(masked.buffer).raw().toBuffer()
  const mid = (Math.floor(plain.height / 2) * plain.width + Math.floor(plain.width / 2)) * 3
  assert.ok(b[mid] + b[mid + 1] + b[mid + 2] > a[mid] + a[mid + 1] + a[mid + 2] + 20, 'Pinsel hellt die Mitte auf')
  assert.equal(b[0], a[0], 'Ecke bleibt unverändert')
}

testInvert()
testUpsample()
testBrush()
testFeather()
testComposite()
testSkyHeuristic()
testPersistence()
void testRenderBrush()
  .then(() => {
    console.log('Maskentests bestanden')
  })
  .catch((error: unknown) => {
    console.error(error)
    process.exit(1)
  })
