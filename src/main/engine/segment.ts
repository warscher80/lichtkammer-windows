import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { copyFile } from 'node:fs/promises'
import sharp from 'sharp'
import {
  detectSkyMask,
  invertMask,
  refineMaskEdges,
  upsampleMask,
  type MaskKind
} from '../../shared/masks'

export interface GrayMask {
  data: Uint8Array
  width: number
  height: number
}

interface ModelSpec {
  id: 'subject' | 'sky'
  file: string
  url: string
  sha256: string
  bytes: number
  label: string
}

const MODELS: ModelSpec[] = [
  {
    id: 'subject',
    file: 'u2netp.onnx',
    url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx',
    sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8',
    bytes: 4_574_861,
    label: 'Motiv-Modell'
  },
  {
    id: 'sky',
    file: 'skyseg_fp16.onnx',
    url: 'https://huggingface.co/voyagerfromeast/skyseg/resolve/main/skyseg_fp16.onnx',
    sha256: '74d87f4a69378a610a6be662f859c38cfbdfdd75ff74bbfc54842965ed6fc9f7',
    bytes: 88_084_505,
    label: 'Himmel-Modell'
  }
]

type ProgressFn = (current: number, total: number, label: string) => void

const sessions = new Map<string, Promise<import('onnxruntime-node').InferenceSession>>()
const memory = new Map<string, GrayMask>()
let downloadLock: Promise<void> | null = null

/** Worker-Threads haben kein Electron-`app`; der Hauptprozess setzt den Pfad. */
export function userDataRoot(): string {
  if (process.env.LICHTKAMMER_USER_DATA) return process.env.LICHTKAMMER_USER_DATA
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app?: { getPath: (name: string) => string } }
    if (electron.app?.getPath) return electron.app.getPath('userData')
  } catch {
    /* Tests ohne Electron */
  }
  return join(tmpdir(), 'lichtkammer')
}

export function modelsDirectory(): string {
  return join(userDataRoot(), 'models')
}

export function maskCacheDirectory(): string {
  return join(userDataRoot(), 'cache', 'masks')
}

export async function ensureMaskModels(onProgress?: ProgressFn): Promise<void> {
  if (!downloadLock) {
    downloadLock = downloadModels(onProgress).finally(() => {
      downloadLock = null
    })
  }
  await downloadLock
}

async function downloadModels(onProgress?: ProgressFn): Promise<void> {
  const dir = modelsDirectory()
  await mkdir(dir, { recursive: true })
  for (const model of MODELS) {
    const target = join(dir, model.file)
    if (existsSync(target)) continue
    const bundled = bundledModel(model.file)
    if (bundled) await copyFile(bundled, target)
  }
  const missing = MODELS.filter((model) => !existsSync(join(dir, model.file)))
  if (missing.length === 0) return
  const total = missing.reduce((sum, model) => sum + model.bytes, 0)
  let done = 0
  for (const model of missing) {
    onProgress?.(done, total, `${model.label} wird geladen`)
    const target = join(dir, model.file)
    const temporary = `${target}.part`
    const response = await fetch(model.url)
    if (!response.ok || !response.body) {
      throw new Error(`${model.label} konnte nicht geladen werden`)
    }
    const chunks: Buffer[] = []
    let received = 0
    const reader = response.body.getReader()
    for (;;) {
      const { done: finished, value } = await reader.read()
      if (finished) break
      if (!value) continue
      chunks.push(Buffer.from(value))
      received += value.byteLength
      onProgress?.(done + received, total, `${model.label} wird geladen`)
    }
    const buffer = Buffer.concat(chunks)
    const hash = createHash('sha256').update(buffer).digest('hex')
    if (hash !== model.sha256) {
      throw new Error(`${model.label} ist beschädigt`)
    }
    await writeFile(temporary, buffer)
    await writeFile(target, buffer)
    done += model.bytes
    onProgress?.(done, total, `${model.label} bereit`)
  }
}

export async function computeAutoMask(options: {
  photoId: string
  kind: Exclude<MaskKind, 'brush'>
  rgb: Buffer
  width: number
  height: number
  onProgress?: ProgressFn
}): Promise<GrayMask> {
  const cacheKey = `${options.photoId}:${options.kind}:${options.width}x${options.height}`
  const cached = memory.get(cacheKey)
  if (cached) return cached
  const disk = await readCachedMask(options.photoId, options.kind, options.width, options.height)
  if (disk) {
    memory.set(cacheKey, disk)
    return disk
  }

  const work = await downscale(options.rgb, options.width, options.height, 640)
  let mask: GrayMask
  if (options.kind === 'sky') {
    mask = await skyMask(work)
  } else {
    const subject = await subjectMask(work, options.onProgress)
    mask =
      options.kind === 'background'
        ? { data: invertMask(subject.data), width: subject.width, height: subject.height }
        : subject
  }
  const refined = refineMaskEdges(mask.data, work.data, mask.width, mask.height, 2)
  const full = upsampleMask(refined, mask.width, mask.height, options.width, options.height)
  const result = { data: full, width: options.width, height: options.height }
  memory.set(cacheKey, result)
  await writeCachedMask(options.photoId, options.kind, result)
  return result
}

async function skyMask(work: { data: Buffer; width: number; height: number }): Promise<GrayMask> {
  try {
    await ensureMaskModels()
    const inferred = await runOnnx('sky', work)
    if (coverage(inferred.data) > 0.02) return inferred
  } catch {
    // Ohne Modell bleibt der Farb- und Lage-Detektor.
  }
  return {
    data: detectSkyMask(work.data, work.width, work.height),
    width: work.width,
    height: work.height
  }
}

async function subjectMask(
  work: { data: Buffer; width: number; height: number },
  onProgress?: ProgressFn
): Promise<GrayMask> {
  await ensureMaskModels(onProgress)
  return runOnnx('subject', work)
}

async function runOnnx(
  id: 'subject' | 'sky',
  work: { data: Buffer; width: number; height: number }
): Promise<GrayMask> {
  const session = await loadSession(id)
  const input = preprocess(work.data, work.width, work.height, 320)
  const tensor = new (await ort()).Tensor('float32', input, [1, 3, 320, 320])
  const output = await session.run({ 'input.1': tensor })
  const pred = output['1959']
  const values = pred.data as Float32Array
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < values.length; i += 1) {
    if (values[i] < min) min = values[i]
    if (values[i] > max) max = values[i]
  }
  const span = Math.max(1e-6, max - min)
  const small = new Uint8Array(320 * 320)
  for (let i = 0; i < small.length; i += 1) {
    small[i] = Math.round(((values[i] - min) / span) * 255)
  }
  return {
    data: upsampleMask(small, 320, 320, work.width, work.height),
    width: work.width,
    height: work.height
  }
}

async function loadSession(id: 'subject' | 'sky'): Promise<import('onnxruntime-node').InferenceSession> {
  const spec = MODELS.find((model) => model.id === id)
  if (!spec) throw new Error('Unbekanntes Modell')
  const path = join(modelsDirectory(), spec.file)
  if (!existsSync(path)) throw new Error('Modell fehlt')
  let pending = sessions.get(id)
  if (!pending) {
    pending = ort().then((runtime) => runtime.InferenceSession.create(path))
    sessions.set(id, pending)
  }
  return pending
}

async function ort(): Promise<typeof import('onnxruntime-node')> {
  return import('onnxruntime-node')
}

function preprocess(rgb: Buffer, width: number, height: number, size: number): Float32Array {
  const input = new Float32Array(3 * size * size)
  const mean = [0.485, 0.456, 0.406]
  const std = [0.229, 0.224, 0.225]
  for (let y = 0; y < size; y += 1) {
    const sy = Math.min(height - 1, Math.round((y + 0.5) * (height / size) - 0.5))
    for (let x = 0; x < size; x += 1) {
      const sx = Math.min(width - 1, Math.round((x + 0.5) * (width / size) - 0.5))
      const i = (sy * width + sx) * 3
      const o = y * size + x
      input[o] = (rgb[i] / 255 - mean[0]) / std[0]
      input[size * size + o] = (rgb[i + 1] / 255 - mean[1]) / std[1]
      input[2 * size * size + o] = (rgb[i + 2] / 255 - mean[2]) / std[2]
    }
  }
  return input
}

async function downscale(
  rgb: Buffer,
  width: number,
  height: number,
  maxEdge: number
): Promise<{ data: Buffer; width: number; height: number }> {
  const longEdge = Math.max(width, height)
  if (longEdge <= maxEdge) return { data: rgb, width, height }
  const { data, info } = await sharp(rgb, { raw: { width, height, channels: 3 } })
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

function coverage(mask: Uint8Array): number {
  let sum = 0
  for (let i = 0; i < mask.length; i += 1) sum += mask[i]
  return sum / (mask.length * 255)
}

async function readCachedMask(
  photoId: string,
  kind: string,
  width: number,
  height: number
): Promise<GrayMask | null> {
  const file = cachePath(photoId, kind)
  if (!existsSync(file)) return null
  try {
    const { data, info } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true })
    const gray = Uint8Array.from(data)
    if (info.width === width && info.height === height) {
      return { data: gray, width, height }
    }
    return { data: upsampleMask(gray, info.width, info.height, width, height), width, height }
  } catch {
    return null
  }
}

async function writeCachedMask(photoId: string, kind: string, mask: GrayMask): Promise<void> {
  const dir = maskCacheDirectory()
  await mkdir(dir, { recursive: true })
  const png = await sharp(Buffer.from(mask.data), {
    raw: { width: mask.width, height: mask.height, channels: 1 }
  })
    .png()
    .toBuffer()
  await writeFile(cachePath(photoId, kind), png)
}

function bundledModel(file: string): string | null {
  const candidates = [
    join(process.cwd(), 'resources', 'models', file),
    join(process.resourcesPath ?? '', 'models', file)
  ]
  return candidates.find((path) => existsSync(path)) ?? null
}

function cachePath(photoId: string, kind: string): string {
  const safe = photoId.replace(/[^a-zA-Z0-9_-]/g, '_')
  return join(maskCacheDirectory(), `${safe}-${kind}.png`)
}

export async function maskToPngDataUrl(mask: GrayMask): Promise<string> {
  const png = await sharp(Buffer.from(mask.data), {
    raw: { width: mask.width, height: mask.height, channels: 1 }
  })
    .png()
    .toBuffer()
  return `data:image/png;base64,${png.toString('base64')}`
}

export async function readModelFile(name: string): Promise<Buffer> {
  return readFile(join(modelsDirectory(), name))
}
