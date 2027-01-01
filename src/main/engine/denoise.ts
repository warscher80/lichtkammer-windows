import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { modelsDirectory } from './segment'

const MODEL = {
  file: 'nafnet-sidd-w32-fp16.onnx',
  url: 'https://huggingface.co/tomfl/obscura-models/resolve/main/nafnet-sidd-w32-fp16.onnx',
  sha256: '74bb136d6e78ebab8490c7db29b5bda37c270bd382a03990c66d9cc17271f581',
  bytes: 58_957_563,
  label: 'Entrausch-Modell'
}

const TILE = 512
const OVERLAP = 32

type ProgressFn = (current: number, total: number, label: string) => void

let sessionPromise: Promise<import('onnxruntime-node').InferenceSession> | null = null
let downloadLock: Promise<void> | null = null
const memory = new Map<string, Buffer>()

export async function ensureDenoiseModel(onProgress?: ProgressFn): Promise<void> {
  if (!downloadLock) {
    downloadLock = downloadModel(onProgress).finally(() => {
      downloadLock = null
    })
  }
  await downloadLock
}

async function downloadModel(onProgress?: ProgressFn): Promise<void> {
  const dir = modelsDirectory()
  await mkdir(dir, { recursive: true })
  const target = join(dir, MODEL.file)
  if (existsSync(target)) return
  onProgress?.(0, MODEL.bytes, `${MODEL.label} wird geladen`)
  const response = await fetch(MODEL.url)
  if (!response.ok || !response.body) throw new Error(`${MODEL.label} konnte nicht geladen werden`)
  const chunks: Buffer[] = []
  let received = 0
  const reader = response.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    chunks.push(Buffer.from(value))
    received += value.byteLength
    onProgress?.(received, MODEL.bytes, `${MODEL.label} wird geladen`)
  }
  const buffer = Buffer.concat(chunks)
  const hash = createHash('sha256').update(buffer).digest('hex')
  if (hash !== MODEL.sha256) throw new Error(`${MODEL.label} ist beschädigt`)
  await writeFile(target, buffer)
  onProgress?.(MODEL.bytes, MODEL.bytes, `${MODEL.label} bereit`)
}

async function session(): Promise<import('onnxruntime-node').InferenceSession> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      await ensureDenoiseModel()
      const ort = await import('onnxruntime-node')
      return ort.InferenceSession.create(join(modelsDirectory(), MODEL.file))
    })()
  }
  return sessionPromise
}

/** KI-Entrauschen, Stärke 0–100. Das volle Ergebnis wird gemerkt, die Stärke danach gemischt. */
export async function applyDenoise(
  pixels: Buffer,
  width: number,
  height: number,
  strength: number,
  cacheKey: string,
  onProgress?: ProgressFn
): Promise<Buffer> {
  const amount = Math.max(0, Math.min(100, strength)) / 100
  if (amount < 0.005) return pixels
  const key = `${cacheKey}|${width}x${height}`
  let cleaned = memory.get(key)
  if (!cleaned) {
    cleaned = await denoiseFull(pixels, width, height, onProgress)
    memory.set(key, cleaned)
    while (memory.size > 4) {
      const oldest = memory.keys().next().value
      if (oldest === undefined) break
      memory.delete(oldest)
    }
  }
  if (amount >= 0.995) return Buffer.from(cleaned)
  const out = Buffer.allocUnsafe(pixels.length)
  for (let i = 0; i < pixels.length; i += 1) {
    out[i] = Math.round(pixels[i] * (1 - amount) + cleaned[i] * amount)
  }
  return out
}

async function denoiseFull(
  pixels: Buffer,
  width: number,
  height: number,
  onProgress?: ProgressFn
): Promise<Buffer> {
  const net = await session()
  const ort = await import('onnxruntime-node')
  const acc = new Float32Array(pixels.length)
  const weight = new Float32Array(width * height)
  const xs = tileStarts(width)
  const ys = tileStarts(height)
  const total = xs.length * ys.length
  let done = 0
  for (const y0 of ys) {
    for (const x0 of xs) {
      const tw = Math.min(TILE, width - x0)
      const th = Math.min(TILE, height - y0)
      const pw = Math.ceil(tw / 16) * 16
      const ph = Math.ceil(th / 16) * 16
      const input = new Float32Array(3 * pw * ph)
      for (let y = 0; y < ph; y += 1) {
        const sy = Math.min(height - 1, y0 + Math.min(y, th - 1))
        for (let x = 0; x < pw; x += 1) {
          const sx = Math.min(width - 1, x0 + Math.min(x, tw - 1))
          const src = (sy * width + sx) * 3
          const dst = y * pw + x
          input[dst] = pixels[src] / 255
          input[pw * ph + dst] = pixels[src + 1] / 255
          input[2 * pw * ph + dst] = pixels[src + 2] / 255
        }
      }
      const result = await net.run({ input: new ort.Tensor('float32', input, [1, 3, ph, pw]) })
      const pred = result.output.data as Float32Array
      for (let y = 0; y < th; y += 1) {
        for (let x = 0; x < tw; x += 1) {
          const w = tileWeight(x, y, tw, th, x0, y0, width, height)
          const i = (y0 + y) * width + (x0 + x)
          const p = i * 3
          const o = y * pw + x
          acc[p] += pred[o] * w
          acc[p + 1] += pred[pw * ph + o] * w
          acc[p + 2] += pred[2 * pw * ph + o] * w
          weight[i] += w
        }
      }
      done += 1
      onProgress?.(done, total, 'Entrauschen')
    }
  }
  const out = Buffer.allocUnsafe(pixels.length)
  for (let i = 0, p = 0; i < weight.length; i += 1, p += 3) {
    const w = weight[i] || 1
    out[p] = clampByte((acc[p] / w) * 255)
    out[p + 1] = clampByte((acc[p + 1] / w) * 255)
    out[p + 2] = clampByte((acc[p + 2] / w) * 255)
  }
  return out
}

function tileStarts(size: number): number[] {
  if (size <= TILE) return [0]
  const starts: number[] = []
  const step = TILE - OVERLAP
  for (let at = 0; at + TILE < size; at += step) starts.push(at)
  const last = size - TILE
  if (starts[starts.length - 1] !== last) starts.push(last)
  return starts
}

function tileWeight(
  x: number,
  y: number,
  tw: number,
  th: number,
  x0: number,
  y0: number,
  width: number,
  height: number
): number {
  const fade = (pos: number, len: number, origin: number, full: number): number => {
    let w = 1
    if (origin > 0 && pos < OVERLAP) w *= (pos + 1) / (OVERLAP + 1)
    if (origin + len < full && pos >= len - OVERLAP) w *= (len - pos) / (OVERLAP + 1)
    return Math.max(0.05, w)
  }
  return fade(x, tw, x0, width) * fade(y, th, y0, height)
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)))
}

/** Nur für Tests: Kachel-Starts ohne Modell. */
export function denoiseTileStarts(size: number): number[] {
  return tileStarts(size)
}
