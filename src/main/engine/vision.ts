import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type * as Ort from 'onnxruntime-node'
import { bibNumbers, clusterFaces, cosine, type FaceHit, type PhotoIndex } from '../../shared/search'
import { loadVocab, tokenize } from './wordpiece'
import { ensureSearchModels } from './searchModels'

type Session = Ort.InferenceSession

let ortModule: typeof Ort | null = null
let visionSession: Session | null = null
let textSession: Session | null = null
let faceSession: Session | null = null
let detSession: Session | null = null
let recSession: Session | null = null
let vocab: Map<string, number> | null = null
let keys: string[] | null = null
let projection: Float32Array | null = null

async function ort(): Promise<typeof Ort> {
  if (!ortModule) ortModule = await import('onnxruntime-node')
  return ortModule
}

function normalize(values: ArrayLike<number>): number[] {
  let sum = 0
  for (let i = 0; i < values.length; i += 1) sum += values[i] * values[i]
  const scale = Math.sqrt(sum) || 1
  return Array.from(values, (value) => value / scale)
}

export async function prepareSearch(onProgress?: (label: string) => void): Promise<void> {
  const dir = await ensureSearchModels(onProgress)
  const runtime = await ort()
  if (!visionSession) visionSession = await runtime.InferenceSession.create(join(dir, 'clip-vision.onnx'))
  if (!textSession) textSession = await runtime.InferenceSession.create(join(dir, 'clip-text.onnx'))
  if (!faceSession) faceSession = await runtime.InferenceSession.create(join(dir, 'face-rfb-320.onnx'))
  if (!detSession) detSession = await runtime.InferenceSession.create(join(dir, 'ocr-det.onnx'))
  if (!recSession) recSession = await runtime.InferenceSession.create(join(dir, 'ocr-rec.onnx'))
  if (!vocab) vocab = loadVocab(await readFile(join(dir, 'clip-vocab.txt'), 'utf8'))
  if (!keys) keys = (await readFile(join(dir, 'ocr-keys.txt'), 'utf8')).split(/\r?\n/).filter((line) => line.length > 0)
  if (!projection) {
    const bytes = await readFile(projectionPath())
    projection = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
  }
}

function projectionPath(): string {
  const candidates = [
    join(process.cwd(), 'resources', 'clip-proj.bin'),
    join(process.resourcesPath ?? '', 'clip-proj.bin')
  ]
  for (const file of candidates) {
    if (file && existsSync(file)) return file
  }
  return candidates[0]
}

async function rgb(path: string, width: number, height: number): Promise<Buffer> {
  return sharp(path).resize(width, height, { fit: 'fill' }).removeAlpha().raw().toBuffer()
}

export async function embedImage(path: string): Promise<number[]> {
  await prepareSearch()
  const runtime = await ort()
  const size = 224
  const pixels = await sharp(path).resize(size, size, { fit: 'cover' }).removeAlpha().raw().toBuffer()
  const mean = [0.48145466, 0.4578275, 0.40821073]
  const std = [0.26862954, 0.26130258, 0.27577711]
  const input = new Float32Array(3 * size * size)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const src = (y * size + x) * 3
      for (let c = 0; c < 3; c += 1) input[c * size * size + y * size + x] = (pixels[src + c] / 255 - mean[c]) / std[c]
    }
  }
  const output = await visionSession!.run({ pixel_values: new runtime.Tensor('float32', input, [1, 3, size, size]) })
  return normalize(output.image_embeds.data as Float32Array)
}

export async function embedText(query: string): Promise<number[]> {
  await prepareSearch()
  const runtime = await ort()
  const ids = tokenize(query, vocab!)
  const inputIds = BigInt64Array.from(ids.map((id) => BigInt(id)))
  const mask = BigInt64Array.from(ids.map(() => 1n))
  const output = await textSession!.run({
    input_ids: new runtime.Tensor('int64', inputIds, [1, ids.length]),
    attention_mask: new runtime.Tensor('int64', mask, [1, ids.length])
  })
  const hidden = output.last_hidden_state.data as Float32Array
  const width = 768
  const pooled = new Float32Array(width)
  for (let token = 0; token < ids.length; token += 1) {
    for (let dim = 0; dim < width; dim += 1) pooled[dim] += hidden[token * width + dim]
  }
  for (let dim = 0; dim < width; dim += 1) pooled[dim] /= ids.length
  const projected = new Float32Array(512)
  for (let out = 0; out < 512; out += 1) {
    let sum = 0
    for (let dim = 0; dim < width; dim += 1) sum += pooled[dim] * projection![dim * 512 + out]
    projected[out] = sum
  }
  return normalize(projected)
}

interface Box {
  x: number
  y: number
  w: number
  h: number
  score: number
}

function nms(boxes: Box[], overlap = 0.4): Box[] {
  const sorted = [...boxes].sort((a, b) => b.score - a.score)
  const kept: Box[] = []
  for (const box of sorted) {
    const clash = kept.some((other) => {
      const x1 = Math.max(box.x, other.x)
      const y1 = Math.max(box.y, other.y)
      const x2 = Math.min(box.x + box.w, other.x + other.w)
      const y2 = Math.min(box.y + box.h, other.y + other.h)
      const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
      const union = box.w * box.h + other.w * other.h - inter
      return union > 0 && inter / union > overlap
    })
    if (!clash) kept.push(box)
  }
  return kept
}

export async function detectFaces(path: string): Promise<Box[]> {
  await prepareSearch()
  const runtime = await ort()
  const width = 320
  const height = 240
  const pixels = await rgb(path, width, height)
  const input = new Float32Array(3 * width * height)
  for (let i = 0; i < width * height; i += 1) {
    for (let c = 0; c < 3; c += 1) input[c * width * height + i] = (pixels[i * 3 + c] - 127) / 128
  }
  const output = await faceSession!.run({ input: new runtime.Tensor('float32', input, [1, 3, height, width]) })
  const scores = output.scores.data as Float32Array
  const boxes = output.boxes.data as Float32Array
  const found: Box[] = []
  const count = scores.length / 2
  for (let i = 0; i < count; i += 1) {
    const score = scores[i * 2 + 1]
    if (score < 0.85) continue
    const x1 = Math.max(0, Math.min(1, boxes[i * 4]))
    const y1 = Math.max(0, Math.min(1, boxes[i * 4 + 1]))
    const x2 = Math.max(0, Math.min(1, boxes[i * 4 + 2]))
    const y2 = Math.max(0, Math.min(1, boxes[i * 4 + 3]))
    if (x2 - x1 < 0.04 || y2 - y1 < 0.04) continue
    found.push({ x: x1, y: y1, w: x2 - x1, h: y2 - y1, score })
  }
  return nms(found).slice(0, 8)
}

async function faceVector(path: string, box: Box): Promise<number[]> {
  const meta = await sharp(path).metadata()
  const width = meta.width ?? 1
  const height = meta.height ?? 1
  const left = Math.max(0, Math.floor(box.x * width))
  const top = Math.max(0, Math.floor(box.y * height))
  const cropW = Math.max(8, Math.min(width - left, Math.ceil(box.w * width)))
  const cropH = Math.max(8, Math.min(height - top, Math.ceil(box.h * height)))
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtemp(join(tmpdir(), 'lk-face-'))
  const tmp = join(dir, 'face.jpg')
  await writeFile(tmp, await sharp(path).extract({ left, top, width: cropW, height: cropH }).jpeg().toBuffer())
  try {
    return await embedImage(tmp)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function components(map: Float32Array, width: number, height: number, threshold: number): Box[] {
  const seen = new Uint8Array(width * height)
  const boxes: Box[] = []
  const stack: number[] = []
  for (let start = 0; start < map.length; start += 1) {
    if (seen[start] || map[start] < threshold) continue
    let minX = width
    let minY = height
    let maxX = 0
    let maxY = 0
    let area = 0
    stack.push(start)
    seen[start] = 1
    while (stack.length > 0) {
      const index = stack.pop() as number
      const x = index % width
      const y = (index / width) | 0
      area += 1
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      const next = [index - 1, index + 1, index - width, index + width]
      for (const n of next) {
        if (n < 0 || n >= map.length || seen[n] || map[n] < threshold) continue
        if (Math.abs((n % width) - x) > 1) continue
        seen[n] = 1
        stack.push(n)
      }
    }
    if (area < 12) continue
    boxes.push({ x: minX / width, y: minY / height, w: (maxX - minX + 1) / width, h: (maxY - minY + 1) / height, score: 1 })
  }
  return boxes.slice(0, 24)
}

async function readText(path: string): Promise<string> {
  await prepareSearch()
  const runtime = await ort()
  const meta = await sharp(path).metadata()
  const srcW = meta.width ?? 1
  const srcH = meta.height ?? 1
  const scale = Math.min(1, 960 / Math.max(srcW, srcH))
  const width = Math.max(32, Math.round((srcW * scale) / 32) * 32)
  const height = Math.max(32, Math.round((srcH * scale) / 32) * 32)
  const pixels = await rgb(path, width, height)
  const mean = [0.485, 0.456, 0.406]
  const std = [0.229, 0.224, 0.225]
  const input = new Float32Array(3 * width * height)
  for (let i = 0; i < width * height; i += 1) {
    for (let c = 0; c < 3; c += 1) input[c * width * height + i] = (pixels[i * 3 + c] / 255 - mean[c]) / std[c]
  }
  const det = await detSession!.run({ x: new runtime.Tensor('float32', input, [1, 3, height, width]) })
  const prob = det[detSession!.outputNames[0]].data as Float32Array
  const dims = det[detSession!.outputNames[0]].dims
  const mapH = Number(dims[dims.length - 2])
  const mapW = Number(dims[dims.length - 1])
  const boxes = components(prob, mapW, mapH, 0.3)
  const lines: string[] = []
  for (const box of boxes) {
    const left = Math.max(0, Math.floor(box.x * srcW) - 2)
    const top = Math.max(0, Math.floor(box.y * srcH) - 2)
    const cropW = Math.max(4, Math.min(srcW - left, Math.ceil(box.w * srcW) + 4))
    const cropH = Math.max(4, Math.min(srcH - top, Math.ceil(box.h * srcH) + 4))
    const recH = 48
    const recW = Math.max(16, Math.min(320, Math.round((cropW / cropH) * recH)))
    const crop = await sharp(path).extract({ left, top, width: cropW, height: cropH }).resize(recW, recH, { fit: 'fill' }).removeAlpha().raw().toBuffer()
    const recIn = new Float32Array(3 * recH * recW)
    for (let i = 0; i < recH * recW; i += 1) {
      for (let c = 0; c < 3; c += 1) recIn[c * recH * recW + i] = crop[i * 3 + c] / 127.5 - 1
    }
    const rec = await recSession!.run({ x: new runtime.Tensor('float32', recIn, [1, 3, recH, recW]) })
    const logits = rec[recSession!.outputNames[0]].data as Float32Array
    const outDims = rec[recSession!.outputNames[0]].dims
    const steps = Number(outDims[1])
    const classes = Number(outDims[2])
    let text = ''
    let prev = -1
    for (let t = 0; t < steps; t += 1) {
      let best = 0
      let bestScore = -Infinity
      for (let c = 0; c < classes; c += 1) {
        const score = logits[t * classes + c]
        if (score > bestScore) {
          bestScore = score
          best = c
        }
      }
      if (best !== 0 && best !== prev) {
        const glyph = keys![best - 1]
        if (glyph) text += glyph
      }
      prev = best
    }
    if (text.trim()) lines.push(text.trim())
  }
  return lines.join(' ')
}

export async function indexPhoto(photoId: string, path: string): Promise<{ index: PhotoIndex; faceVectors: number[][] }> {
  const embedding = await embedImage(path)
  const text = await readText(path)
  const faces = await detectFaces(path)
  const faceVectors: number[][] = []
  const hits: FaceHit[] = []
  for (const face of faces) {
    faceVectors.push(await faceVector(path, face))
    hits.push({ x: face.x, y: face.y, w: face.w, h: face.h, cluster: 0 })
  }
  return {
    index: { photoId, embedding, text, bibs: bibNumbers(text), faces: hits },
    faceVectors
  }
}

export function assignClusters(indexes: PhotoIndex[], vectors: { photoId: string; face: number; vector: number[] }[], offset = 0): void {
  const clusters = clusterFaces(vectors.map((item) => ({ photoId: item.photoId, vector: item.vector }))).map((id) => id + offset)
  vectors.forEach((item, index) => {
    const photo = indexes.find((entry) => entry.photoId === item.photoId)
    if (photo?.faces[item.face]) photo.faces[item.face].cluster = clusters[index]
  })
}

export function rankPhotos(indexes: PhotoIndex[], query: number[], names: Map<number, string>, text: string): { photoId: string; score: number }[] {
  const needle = text.trim().toLowerCase()
  return indexes
    .map((item) => {
      let score = cosine(item.embedding, query)
      const hay = `${item.text} ${item.bibs.join(' ')}`.toLowerCase()
      if (needle && hay.includes(needle)) score += 1
      for (const face of item.faces) {
        const name = names.get(face.cluster)?.toLowerCase()
        if (needle && name && name.includes(needle)) score += 1.2
      }
      return { photoId: item.photoId, score }
    })
    .sort((a, b) => b.score - a.score)
}
