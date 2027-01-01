import sharp from 'sharp'
import { raceScore } from '../../shared/race'
import { computeAutoMask } from './segment'

export interface RaceMetrics {
  score: number
  subjectSharpness: number
  motion: number
  exposure: number
  eyesClosed: boolean
}

export async function scoreThumb(thumbPath: string, photoId: string): Promise<RaceMetrics> {
  const { data, info } = await sharp(thumbPath).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const width = info.width
  const height = info.height
  let mask: Uint8Array | null = null
  try {
    const subject = await computeAutoMask({ photoId, kind: 'subject', rgb: data, width, height })
    if (subject.width === width && subject.height === height) mask = subject.data
  } catch {
    mask = null
  }
  const gray = new Uint8Array(width * height)
  let clip = 0
  let dark = 0
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 3) {
    const y = Math.round(0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2])
    gray[i] = y
    if (y > 250) clip += 1
    if (y < 12) dark += 1
  }
  const subjectSharpness = maskedSharpness(gray, width, height, mask)
  const motion = motionAmount(gray, width, height, mask)
  const exposure = Math.min(100, (clip / gray.length) * 400 + (dark / gray.length) * 180)
  const eyesClosed = mask ? closedEyes(gray, width, height, mask) : false
  return {
    subjectSharpness,
    motion,
    exposure,
    eyesClosed,
    score: raceScore({ subjectSharpness, motion, exposure, eyesClosed })
  }
}

function maskedSharpness(gray: Uint8Array, width: number, height: number, mask: Uint8Array | null): number {
  let sum = 0
  let sumSq = 0
  let count = 0
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x
      if (mask && mask[i] < 80) continue
      const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - width] - gray[i + width]
      sum += lap
      sumSq += lap * lap
      count += 1
    }
  }
  if (count < 30) return maskedSharpness(gray, width, height, null)
  const variance = sumSq / count - (sum / count) ** 2
  return Math.max(0, Math.min(100, Math.round(20 * Math.log2(variance + 1) - 70)))
}

function motionAmount(gray: Uint8Array, width: number, height: number, mask: Uint8Array | null): number {
  let dx = 0
  let dy = 0
  let count = 0
  for (let y = 1; y < height - 1; y += 2) {
    for (let x = 1; x < width - 1; x += 2) {
      const i = y * width + x
      if (mask && mask[i] < 80) continue
      dx += Math.abs(gray[i + 1] - gray[i - 1])
      dy += Math.abs(gray[i + width] - gray[i - width])
      count += 1
    }
  }
  if (count === 0) return 0
  const ax = dx / count
  const ay = dy / count
  const ratio = Math.max(ax, ay) / Math.max(1, Math.min(ax, ay))
  return Math.max(0, Math.min(100, Math.round((ratio - 1.4) * 40)))
}

/** Einfache Prüfung: im oberen Teil des Motivs fehlt Kontrast, wie bei geschlossenen Augen. */
function closedEyes(gray: Uint8Array, width: number, height: number, mask: Uint8Array): boolean {
  let minY = height
  let maxY = 0
  let minX = width
  let maxX = 0
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (mask[y * width + x] < 120) continue
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      if (x < minX) minX = x
      if (x > maxX) maxX = x
    }
  }
  const boxH = maxY - minY
  const boxW = maxX - minX
  if (boxH < 24 || boxW < 16 || boxH < boxW * 0.8) return false
  const y0 = minY + Math.round(boxH * 0.18)
  const y1 = minY + Math.round(boxH * 0.38)
  let sum = 0
  let sumSq = 0
  let count = 0
  for (let y = y0; y < y1; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const i = y * width + x
      if (mask[i] < 120) continue
      sum += gray[i]
      sumSq += gray[i] * gray[i]
      count += 1
    }
  }
  if (count < 20) return false
  const variance = sumSq / count - (sum / count) ** 2
  return variance < 40
}
