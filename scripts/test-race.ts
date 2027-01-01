import assert from 'node:assert/strict'
import sharp from 'sharp'
import { groupBursts, pickBurst, raceScore } from '../src/shared/race'
import { suggestSnowEdits } from '../src/shared/snow'

async function pattern(blur: number): Promise<{ rgb: Buffer; width: number; height: number }> {
  const width = 160
  const height = 100
  const rgb = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const on = (x >> 3) % 2 === (y >> 3) % 2
      const i = (y * width + x) * 3
      rgb[i] = on ? 220 : 30
      rgb[i + 1] = on ? 210 : 40
      rgb[i + 2] = on ? 200 : 50
    }
  }
  if (blur <= 0) return { rgb, width, height }
  const out = await sharp(rgb, { raw: { width, height, channels: 3 } }).blur(blur).raw().toBuffer()
  return { rgb: out, width, height }
}

function lap(rgb: Buffer, width: number, height: number): number {
  let sum = 0
  let sumSq = 0
  let count = 0
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = (y * width + x) * 3
      const y0 = 0.2126 * rgb[i] + 0.7152 * rgb[i + 1] + 0.0722 * rgb[i + 2]
      const yl = 0.2126 * rgb[i - 3] + 0.7152 * rgb[i - 2] + 0.0722 * rgb[i - 1]
      const yr = 0.2126 * rgb[i + 3] + 0.7152 * rgb[i + 4] + 0.0722 * rgb[i + 5]
      const lapv = 2 * y0 - yl - yr
      sum += lapv
      sumSq += lapv * lapv
      count += 1
    }
  }
  return sumSq / count - (sum / count) ** 2
}

async function main(): Promise<void> {
  const sharpShot = await pattern(0)
  const softShot = await pattern(4)
  const sharpScore = raceScore({ subjectSharpness: Math.min(100, lap(sharpShot.rgb, 160, 100) / 8), motion: 0, exposure: 0, eyesClosed: false })
  const softScore = raceScore({ subjectSharpness: Math.min(100, lap(softShot.rgb, 160, 100) / 8), motion: 20, exposure: 0, eyesClosed: false })
  assert.ok(sharpScore > softScore, `scharf ${sharpScore} vor unscharf ${softScore}`)

  const bursts = groupBursts([
    { id: 'a', capturedAt: 1000, hash: 'ffffffffffffffff', sharpness: 10, score: 20 },
    { id: 'b', capturedAt: 1800, hash: 'ffffffffffffffff', sharpness: 40, score: 80 },
    { id: 'c', capturedAt: 9000, hash: '00000000000000ff', sharpness: 30, score: 50 }
  ])
  assert.equal(bursts.length, 2)
  assert.deepEqual(bursts[0], ['a', 'b'])
  const pick = pickBurst([
    { id: 'a', hash: 'ff', sharpness: 10, score: 20 },
    { id: 'b', hash: 'fe', sharpness: 40, score: 80 }
  ])
  assert.equal(pick.favoriteId, 'b')
  assert.deepEqual(pick.rejectIds, ['a'])

  const width = 80
  const height = 60
  const snow = Buffer.alloc(width * height * 3)
  for (let i = 0; i < snow.length; i += 3) {
    snow[i] = 168
    snow[i + 1] = 176
    snow[i + 2] = 198
  }
  const adjust = suggestSnowEdits(snow, width, height)
  assert.ok(adjust.snowShare > 0.9)
  assert.ok(adjust.temperature > 8, `Schnee braucht Wärme, war ${adjust.temperature}`)
  assert.ok(adjust.exposure > 0.1, `Schnee soll heller werden, war ${adjust.exposure}`)

  const neutral = Buffer.alloc(width * height * 3, 40)
  assert.equal(suggestSnowEdits(neutral, width, height).temperature, 0)
  console.log('Skirennen und Schnee: ok')
}

void main()
