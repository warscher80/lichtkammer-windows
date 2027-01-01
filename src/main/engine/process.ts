import { detectMotif } from '../../shared/motif'
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import sharp from 'sharp'
import { suggestEdits, varianceToScore, type ImageStats } from './auto'
import { hashToHex, perceptualHashFromGray } from './hash'
import { decodeSensorRaw, isSensorRaw, readEmbeddedPreview, readSensorCamera } from './rawDecode'
import { applyLensCorrection, type LensShot } from './lens'
import { extractLargestJpeg } from './rawExtract'
import { readShotMeta } from './exifMeta'
import { buildChannelLut } from '../../shared/color'
import { effectiveEdits, LOOKS, monochromeAmount } from '../../shared/looks'
import { hasColorWork, type DevelopedFrom, type EditParams } from '../../shared/types'
import { adjustHsl, geometryExtract, needsGeometry, rotatedSize, skyMask } from '../../shared/develop'
import {
  applyMaskedAdjustments,
  featherMask,
  overlayMask,
  rasterizeBrush,
  upsampleMask,
  type PhotoMask
} from '../../shared/masks'
import { computeAutoMask } from './segment'
import { applyDenoise } from './denoise'

sharp.cache({ files: 16, memory: 64 })

export interface AnalyzeResult {
  width: number
  height: number
  sharpness: number
  sharpnessScore: number
  hash: string
  pHash: string
  contentHash: string
  capturedAt: number | null
  autoEdits: EditParams
  thumb: Buffer
  developedFrom: DevelopedFrom
  usedEmbeddedPreview: boolean
  camera?: string
  lens?: string
  iso?: number | null
  motif?: 'portrait' | 'landscape' | 'night' | 'other'
}

export interface RenderResult {
  buffer: Buffer
  width: number
  height: number
  histogram: number[]
  mime: 'image/jpeg' | 'image/png'
}

/** Kantenlänge der Analysegröße: Schärfe, Hashes und Statistik werden hier gemessen. */
const ANALYSIS_EDGE = 1440
/** Kantenlänge der Listenvorschau. */
const THUMB_EDGE = 480

/**
 * Analysiert ein Foto in einem Durchgang: Datei einmal lesen, einmal verkleinert dekodieren
 * (JPEG: Shrink-on-load), daraus Schärfe, Hashes, Statistik, Automatik und Vorschau ableiten.
 */
export async function analyzeFile(filePath: string): Promise<AnalyzeResult> {
  const file = await readFile(filePath)
  const base = await openForAnalysis(filePath, file)
  // Schärfe wie bisher auf 480 px gemessen; die RGB-Kopie in gleicher Größe dient der Vorschau.
  const rawInput = { raw: { width: base.width, height: base.height, channels: 3 as const } }
  const [gray, small] = await Promise.all([
    sharp(base.data, rawInput)
      .resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: 'inside' })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true }),
    sharp(base.data, rawInput)
      .resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: 'inside' })
      .raw()
      .toBuffer({ resolveWithObject: true })
  ])
  const sharpness = laplacianVariance(gray.data, gray.info.width, gray.info.height)
  const [hash, pHash] = await Promise.all([
    differenceHashFromRgb(base.data, base.width, base.height),
    perceptualHashFromRgb(base.data, base.width, base.height)
  ])
  const stats = measureStats(base.data)
  const score = varianceToScore(sharpness)
  const autoEdits = suggestEdits(stats, score)
  const shotMeta = readShotMeta(file)
  const thumb = await renderDecoded(
    {
      data: small.data,
      width: small.info.width,
      height: small.info.height,
      fullWidth: base.fullWidth,
      fullHeight: base.fullHeight,
      developedFrom: base.developedFrom
    },
    autoEdits,
    'jpeg',
    78,
    false,
    true,
    filePath,
    false
  )
  return {
    width: base.fullWidth,
    height: base.fullHeight,
    sharpness,
    sharpnessScore: score,
    hash,
    pHash,
    contentHash: createHash('sha256').update(file).digest('hex'),
    capturedAt: readCaptureTime(file),
    autoEdits,
    thumb: thumb.buffer,
    developedFrom: base.developedFrom,
    usedEmbeddedPreview: base.developedFrom === 'embedded-preview',
    camera: base.camera ?? shotMeta.camera,
    lens: shotMeta.lens,
    iso: shotMeta.iso ?? null,
    motif: detectMotif(small.data, small.info.width, small.info.height)
  }
}

export async function renderImage(options: {
  filePath: string
  edits: EditParams
  maxEdge: number
  format: 'jpeg' | 'png'
  quality: number
  ignoreCrop?: boolean
  photoId?: string
  overlay?: boolean
}): Promise<RenderResult> {
  const decoded = await openImageCached(options.filePath, options.maxEdge)
  return renderDecoded(
    decoded,
    options.edits,
    options.format,
    options.quality,
    options.ignoreCrop === true,
    options.maxEdge > 0,
    options.photoId ?? options.filePath,
    options.overlay === true
  )
}

/** Dekodierte Vorschau für die Masken-Erkennung. */
export async function decodePreview(filePath: string, maxEdge: number): Promise<Decoded> {
  return openImageCached(filePath, maxEdge)
}

/** Maske in der Geometrie des entwickelten Bildes (für Overlay und Grafikkarte). */
export async function buildMaskRaster(options: {
  filePath: string
  photoId: string
  mask: PhotoMask
  edits: EditParams
  maxEdge: number
  ignoreCrop?: boolean
}): Promise<{ data: Uint8Array; width: number; height: number } | null> {
  const decoded = correctDecoded(await openImageCached(options.filePath, options.maxEdge), options.edits)
  const effective = effectiveEdits(options.edits)
  const geo = await applyGeometry(decoded.data, decoded.width, decoded.height, effective, options.ignoreCrop === true)
  const raster = await rasterForMask(options.mask, decoded, geo, effective, options.ignoreCrop === true, options.photoId)
  if (!raster) return null
  return { data: raster, width: geo.width, height: geo.height }
}

/** Kleine Vorschauen aller Looks für das aktuelle Foto. */
export async function renderLooks(options: { filePath: string; edits: EditParams; edge: number; photoId?: string }): Promise<Buffer[]> {
  const decoded = correctDecoded(await openImageCached(options.filePath, options.edge), options.edits)
  const results: Buffer[] = []
  for (const look of LOOKS) {
    const edits = { ...options.edits, preset: look.id, presetStrength: 100, crop: options.edits.crop }
    const rendered = await renderDecoded(decoded, { ...edits, sharpen: 0, noise: 0 }, 'jpeg', 72, false, true, options.photoId ?? options.filePath, false)
    results.push(rendered.buffer)
  }
  return results
}

const decodeCache = new Map<string, { decoded: Decoded; mtime: number }>()
const DECODE_CACHE_SIZE = 4

/** Dekodierte Vorschau-Bilder im Speicher halten, damit Regler flüssig reagieren. */
async function openImageCached(filePath: string, maxEdge: number): Promise<Decoded> {
  if (maxEdge <= 0) return openImage(filePath, maxEdge)
  let mtime = 0
  try {
    mtime = (await stat(filePath)).mtimeMs
  } catch {
    mtime = 0
  }
  const key = `${filePath}|${maxEdge}`
  const hit = decodeCache.get(key)
  if (hit && hit.mtime === mtime) {
    decodeCache.delete(key)
    decodeCache.set(key, hit)
    return hit.decoded
  }
  const decoded = await openImage(filePath, maxEdge)
  decodeCache.set(key, { decoded, mtime })
  while (decodeCache.size > DECODE_CACHE_SIZE) {
    const oldest = decodeCache.keys().next().value
    if (oldest === undefined) break
    decodeCache.delete(oldest)
  }
  return decoded
}

export async function channelMeans(
  filePath: string
): Promise<{ r: number; g: number; b: number; y: number }> {
  const decoded = await openImage(filePath, 480)
  let red = 0
  let green = 0
  let blue = 0
  const count = decoded.data.length / 3
  for (let index = 0; index < decoded.data.length; index += 3) {
    red += decoded.data[index]
    green += decoded.data[index + 1]
    blue += decoded.data[index + 2]
  }
  const r = red / count / 255
  const g = green / count / 255
  const b = blue / count / 255
  return { r, g, b, y: 0.2126 * r + 0.7152 * g + 0.0722 * b }
}

export interface Decoded {
  data: Buffer
  width: number
  height: number
  fullWidth: number
  fullHeight: number
  developedFrom: DevelopedFrom
  camera?: string
  lens?: LensShot
}

/** Import und Bibliothek: RAW über die eingebettete Vorschau, damit tausende Dateien schnell bleiben. */
async function openForAnalysis(filePath: string, file: Buffer): Promise<Decoded> {
  if (isSensorRaw(filePath)) {
    const preview = (await readEmbeddedPreview(filePath, file)) ?? extractLargestJpeg(file)
    if (preview) {
      try {
        const decoded = await decode(preview, ANALYSIS_EDGE)
        const camera = await readSensorCamera(filePath, file)
        return {
          ...decoded,
          developedFrom: camera === null ? 'embedded-preview' : 'sensor',
          camera: camera ?? undefined
        }
      } catch {
        /* Sensorweg unten */
      }
    }
  }
  return openImage(filePath, ANALYSIS_EDGE, file)
}

async function openImage(filePath: string, maxEdge: number, file?: Buffer): Promise<Decoded> {
  if (isSensorRaw(filePath)) {
    try {
      const sensor = await decodeSensorRaw(filePath, maxEdge, file)
      const sized = await fitEdge(sensor.rgb, sensor.width, sensor.height, maxEdge)
      return {
        data: sized.data,
        width: sized.width,
        height: sized.height,
        fullWidth: sensor.fullWidth,
        fullHeight: sensor.fullHeight,
        developedFrom: 'sensor',
        camera: sensor.camera,
        lens: sensor.lens
      }
    } catch {
      // Keine Sensordaten (oder unbekanntes Format): eingebettete Vorschau.
    }
  }
  try {
    const decoded = await decode(file ?? filePath, maxEdge)
    return { ...decoded, developedFrom: 'raster' }
  } catch (error) {
    const bytes = file ?? (await readFile(filePath))
    const embedded = extractLargestJpeg(bytes)
    if (!embedded) {
      throw new Error('Keine lesbare Bilddaten und keine eingebettete Vorschau', { cause: error })
    }
    const decoded = await decode(embedded, maxEdge)
    return { ...decoded, developedFrom: 'embedded-preview' }
  }
}

async function fitEdge(
  rgb: Buffer,
  width: number,
  height: number,
  maxEdge: number
): Promise<{ data: Buffer; width: number; height: number }> {
  const longEdge = Math.max(width, height)
  if (maxEdge <= 0 || longEdge <= maxEdge) return { data: rgb, width, height }
  const { data, info } = await sharp(rgb, { raw: { width, height, channels: 3 } })
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

async function decode(
  input: string | Buffer,
  maxEdge: number
): Promise<Omit<Decoded, 'developedFrom' | 'camera'>> {
  const metadata = await sharp(input, { failOn: 'none' }).metadata()
  let fullWidth = metadata.width ?? 0
  let fullHeight = metadata.height ?? 0
  const orientation = metadata.orientation ?? 1
  if (orientation >= 5 && orientation <= 8) {
    const swap = fullWidth
    fullWidth = fullHeight
    fullHeight = swap
  }
  let pipeline = sharp(input, { failOn: 'none' }).rotate()
  const longEdge = Math.max(fullWidth, fullHeight)
  const edge = maxEdge > 0 ? maxEdge : longEdge > 10000 ? 10000 : 0
  if (edge > 0 && longEdge > edge) {
    pipeline = pipeline.resize({ width: edge, height: edge, fit: 'inside' })
  }
  const { data, info } = await pipeline
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  if (info.channels !== 3) {
    throw new Error('Farbkanäle konnten nicht gelesen werden')
  }
  return {
    data,
    width: info.width,
    height: info.height,
    fullWidth: fullWidth || info.width,
    fullHeight: fullHeight || info.height
  }
}

async function differenceHashFromRgb(pixels: Buffer, width: number, height: number): Promise<string> {
  const { data, info } = await sharp(pixels, { raw: { width, height, channels: 3 } })
    .resize(9, 8, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true })
  let hash = 0n
  let bit = 0n
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width - 1; x += 1) {
      const left = data[y * info.width + x]
      const right = data[y * info.width + x + 1]
      if (left > right) hash |= 1n << bit
      bit += 1n
    }
  }
  return hashToHex(hash)
}

async function perceptualHashFromRgb(pixels: Buffer, width: number, height: number): Promise<string> {
  const { data, info } = await sharp(pixels, { raw: { width, height, channels: 3 } })
    .resize(32, 32, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return perceptualHashFromGray(data, info.width, info.height)
}

function readCaptureTime(file: Buffer): number | null {
  const slice = file.subarray(0, Math.min(file.length, 512 * 1024)).toString('latin1')
  const match = slice.match(/(20\d{2}|19\d{2}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
  if (!match) return null
  const [, year, month, day, hour, minute, second] = match
  const stamp = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))
  return Number.isFinite(stamp) ? stamp : null
}

function laplacianVariance(pixels: Buffer, width: number, height: number): number {
  let sum = 0
  let sumSquares = 0
  let count = 0
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x
      const lap =
        4 * pixels[index] - pixels[index - 1] - pixels[index + 1] - pixels[index - width] - pixels[index + width]
      sum += lap
      sumSquares += lap * lap
      count += 1
    }
  }
  if (count === 0) return 0
  const mean = sum / count
  return Math.max(0, sumSquares / count - mean * mean)
}

function measureStats(pixels: Buffer): ImageStats {
  const bins = new Uint32Array(256)
  let red = 0
  let green = 0
  let blue = 0
  let saturation = 0
  let neutralR = 0
  let neutralG = 0
  let neutralB = 0
  let neutralCount = 0
  let midCount = 0
  let meanL = 0
  let meanSquares = 0
  let clipCount = 0
  let darkCount = 0
  const count = pixels.length / 3

  for (let index = 0; index < pixels.length; index += 3) {
    const r = pixels[index] / 255
    const g = pixels[index + 1] / 255
    const b = pixels[index + 2] / 255
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    meanL += y
    meanSquares += y * y
    bins[Math.min(255, Math.max(0, Math.round(y * 255)))] += 1
    if (y > 0.98) clipCount += 1
    if (y < 0.12) darkCount += 1
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const sat = max === 0 ? 0 : (max - min) / max
    saturation += sat
    if (y > 0.08 && y < 0.92) {
      red += r
      green += g
      blue += b
      midCount += 1
      if (sat < 0.18) {
        neutralR += r
        neutralG += g
        neutralB += b
        neutralCount += 1
      }
    }
  }

  const mean = count > 0 ? meanL / count : 0
  const variance = count > 0 ? meanSquares / count - mean * mean : 0
  return {
    meanL: mean,
    std: Math.sqrt(Math.max(0, variance)),
    p5: percentile(bins, count, 0.05),
    p95: percentile(bins, count, 0.95),
    p1: percentile(bins, count, 0.01),
    p99: percentile(bins, count, 0.99),
    clipShare: count ? clipCount / count : 0,
    darkShare: count ? darkCount / count : 0,
    meanR: midCount ? red / midCount : 0.5,
    meanG: midCount ? green / midCount : 0.5,
    meanB: midCount ? blue / midCount : 0.5,
    meanSat: count ? saturation / count : 0,
    neutralR: neutralCount ? neutralR / neutralCount : 0.5,
    neutralG: neutralCount ? neutralG / neutralCount : 0.5,
    neutralB: neutralCount ? neutralB / neutralCount : 0.5,
    neutralCount,
    midCount
  }
}

function percentile(bins: Uint32Array, total: number, ratio: number): number {
  const target = Math.max(1, Math.round(total * ratio))
  let seen = 0
  for (let index = 0; index < bins.length; index += 1) {
    seen += bins[index]
    if (seen >= target) return index / 255
  }
  return 1
}

/** Gleiche Rechnung wie renderDecoded, aber als rohe RGB-Pixel (Referenz für den Grafikkarten-Vergleich). */
export async function renderRaw(
  decoded: Decoded,
  edits: EditParams,
  ignoreCrop = false
): Promise<{ data: Buffer; width: number; height: number; histogram: number[] }> {
  const effective = effectiveEdits(edits)
  const mono = monochromeAmount(edits)
  decoded = correctDecoded(decoded, effective)
  const geo = await applyGeometry(decoded.data, decoded.width, decoded.height, effective, ignoreCrop)
  const cleaned = await maybeDenoise(geo.data, geo.width, geo.height, effective, '')
  const sky = effective.skyEnhance ? await buildSkyMask(cleaned, geo.width, geo.height) : null
  const colored = applyColor(cleaned, effective, mono, sky)
  const detailed = await applyDetail(colored.pixels, geo.width, geo.height, effective)
  const masked = await applyMasks(detailed, decoded, geo, effective, ignoreCrop)
  return { data: masked.pixels, width: geo.width, height: geo.height, histogram: histogramOf(masked.pixels) }
}

async function maybeDenoise(
  pixels: Buffer,
  width: number,
  height: number,
  edits: EditParams,
  photoId: string
): Promise<Buffer> {
  if ((edits.denoise ?? 0) < 1) return pixels
  return applyDenoise(pixels, width, height, edits.denoise, photoId || 'anon')
}

function correctDecoded(decoded: Decoded, edits: EditParams): Decoded {
  const data = applyLensCorrection(decoded.data, decoded.width, decoded.height, decoded.lens ?? null, edits)
  return data === decoded.data ? decoded : { ...decoded, data }
}

/** Dekodiertes Foto in Bildschirmgröße (roh, RGB) für die Grafikkarten-Vorschau. */
export async function decodeRaw(filePath: string, maxEdge: number, edits?: EditParams): Promise<Decoded> {
  const decoded = await openImageCached(filePath, maxEdge)
  return edits ? correctDecoded(decoded, edits) : decoded
}

async function renderDecoded(
  decoded: Decoded,
  edits: EditParams,
  format: 'jpeg' | 'png',
  quality: number,
  ignoreCrop = false,
  fast = false,
  photoId = '',
  overlay = false
): Promise<RenderResult> {
  const effective = effectiveEdits(edits)
  const mono = monochromeAmount(edits)
  decoded = correctDecoded(decoded, effective)
  const geo = await applyGeometry(decoded.data, decoded.width, decoded.height, effective, ignoreCrop)
  const cleaned = await maybeDenoise(geo.data, geo.width, geo.height, effective, photoId)
  const sky = effective.skyEnhance ? await buildSkyMask(cleaned, geo.width, geo.height) : null
  const colored = applyColor(cleaned, effective, mono, sky)
  const detailed = await applyDetail(colored.pixels, geo.width, geo.height, effective)
  const masked = await applyMasks(detailed, decoded, geo, effective, ignoreCrop, photoId, overlay)
  const pipeline = sharp(masked.pixels, {
    raw: { width: geo.width, height: geo.height, channels: 3 }
  })
  const buffer =
    format === 'png'
      ? await pipeline.png({ compressionLevel: 9 }).toBuffer()
      : await pipeline
          .jpeg({ quality: clampInt(quality, 40, 100), mozjpeg: !fast, chromaSubsampling: fast ? '4:2:0' : '4:4:4' })
          .toBuffer()
  return {
    buffer,
    width: geo.width,
    height: geo.height,
    histogram: masked.histogram,
    mime: format === 'png' ? 'image/png' : 'image/jpeg'
  }
}

async function applyMasks(
  pixels: Buffer,
  decoded: Decoded,
  geo: { data: Buffer; width: number; height: number },
  edits: EditParams,
  ignoreCrop: boolean,
  photoId = '',
  overlay = false
): Promise<{ pixels: Buffer; histogram: number[] }> {
  const masks = edits.masks ?? []
  if (masks.length === 0) return { pixels, histogram: histogramOf(pixels) }
  let current = pixels
  for (const mask of masks) {
    if (!mask.visible) continue
    const raster = await rasterForMask(mask, decoded, geo, edits, ignoreCrop, photoId)
    if (!raster) continue
    current = applyMaskedAdjustments(current, geo.width, geo.height, raster, mask.adjustments)
    if (overlay && mask.overlay) current = overlayMask(current, raster)
  }
  return { pixels: current, histogram: histogramOf(current) }
}

export async function rasterForMask(
  mask: PhotoMask,
  decoded: Decoded,
  geo: { width: number; height: number },
  edits: EditParams,
  ignoreCrop: boolean,
  photoId: string
): Promise<Uint8Array | null> {
  if (mask.kind === 'brush') {
    if (mask.strokes.length === 0) return null
    return rasterizeBrush(mask.strokes, geo.width, geo.height, mask.feather)
  }
  if (!photoId) return null
  const computed = await computeAutoMask({
    photoId,
    kind: mask.kind,
    rgb: decoded.data,
    width: decoded.width,
    height: decoded.height
  })
  const sized =
    computed.width === decoded.width && computed.height === decoded.height
      ? computed.data
      : upsampleMask(computed.data, computed.width, computed.height, decoded.width, decoded.height)
  const warped = await applyGeometryToMask(sized, decoded.width, decoded.height, edits, ignoreCrop)
  const fitted =
    warped.width === geo.width && warped.height === geo.height
      ? warped.data
      : upsampleMask(warped.data, warped.width, warped.height, geo.width, geo.height)
  return featherMask(fitted, geo.width, geo.height, mask.feather)
}

async function applyGeometryToMask(
  mask: Uint8Array,
  width: number,
  height: number,
  edits: EditParams,
  ignoreCrop: boolean
): Promise<{ data: Uint8Array; width: number; height: number }> {
  if (!needsGeometry(edits, ignoreCrop)) return { data: mask, width, height }
  const rgb = Buffer.alloc(mask.length * 3)
  for (let i = 0; i < mask.length; i += 1) {
    rgb[i * 3] = mask[i]
    rgb[i * 3 + 1] = mask[i]
    rgb[i * 3 + 2] = mask[i]
  }
  const geo = await applyGeometry(rgb, width, height, edits, ignoreCrop)
  const out = new Uint8Array(geo.width * geo.height)
  for (let i = 0; i < out.length; i += 1) out[i] = geo.data[i * 3]
  return { data: out, width: geo.width, height: geo.height }
}

function histogramOf(pixels: Buffer): number[] {
  const histogram = new Array<number>(48).fill(0)
  for (let index = 0; index < pixels.length; index += 3) {
    const lum = (0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2]) / 255
    histogram[Math.min(47, Math.max(0, Math.round(lum * 47)))] += 1
  }
  const peak = histogram.reduce((max, value) => Math.max(max, value), 1)
  return histogram.map((value) => value / peak)
}

/** Drehen (90°-Schritte), Begradigen und Zuschneiden. */
async function applyGeometry(
  pixels: Buffer,
  width: number,
  height: number,
  edits: EditParams,
  ignoreCrop: boolean
): Promise<{ data: Buffer; width: number; height: number }> {
  if (!needsGeometry(edits, ignoreCrop)) return { data: pixels, width, height }
  const base = rotatedSize(width, height, edits.rotate)
  const angle = edits.rotate + edits.straighten
  let data = pixels
  let canvasWidth = width
  let canvasHeight = height
  if (Math.abs(angle % 360) > 0.001) {
    const rotated = await sharp(pixels, { raw: { width, height, channels: 3 } })
      .rotate(angle, { background: { r: 0, g: 0, b: 0 } })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    data = rotated.data
    canvasWidth = rotated.info.width
    canvasHeight = rotated.info.height
  }
  const rect = geometryExtract({
    baseWidth: base.width,
    baseHeight: base.height,
    canvasWidth,
    canvasHeight,
    straighten: edits.straighten,
    crop: ignoreCrop ? null : edits.crop
  })
  if (rect.left === 0 && rect.top === 0 && rect.width === canvasWidth && rect.height === canvasHeight) {
    return { data, width: canvasWidth, height: canvasHeight }
  }
  const out = await sharp(data, { raw: { width: canvasWidth, height: canvasHeight, channels: 3 } })
    .extract(rect)
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data: out.data, width: out.info.width, height: out.info.height }
}

async function buildSkyMask(pixels: Buffer, width: number, height: number): Promise<Buffer | null> {
  const long = 192
  const small = await sharp(pixels, { raw: { width, height, channels: 3 } })
    .resize({ width: long, height: long, fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const mask = skyMask(small.data, small.info.width, small.info.height)
  if (!mask) return null
  return sharp(Buffer.from(mask), { raw: { width: small.info.width, height: small.info.height, channels: 1 } })
    .resize(width, height, { fit: 'fill', kernel: 'linear' })
    .extractChannel(0)
    .raw()
    .toBuffer()
}

export function applyColor(
  pixels: Buffer,
  edits: EditParams,
  mono = 0,
  sky: Buffer | null = null
): { pixels: Buffer; histogram: number[] } {
  const lutR = buildChannelLut(edits, 'r')
  const lutG = buildChannelLut(edits, 'g')
  const lutB = buildChannelLut(edits, 'b')
  const output = Buffer.allocUnsafe(pixels.length)
  const histogram = new Array<number>(48).fill(0)
  const satMul = edits.saturation / 100
  const vib = edits.vibrance / 100
  const hsl = hasColorWork(edits)
  const hslOut = [0, 0, 0]
  const keep = 1 - Math.min(1, Math.max(0, mono))

  for (let index = 0, pixel = 0; index < pixels.length; index += 3, pixel += 1) {
    let r = lutR[pixels[index]] / 255
    let g = lutG[pixels[index + 1]] / 255
    let b = lutB[pixels[index + 2]] / 255
    if (hsl) {
      adjustHsl(r, g, b, edits.hslHue, edits.hslSat, edits.hslLum, hslOut)
      r = hslOut[0]
      g = hslOut[1]
      b = hslOut[2]
    }
    let y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    let dr = r - y
    let dg = g - y
    let db = b - y
    const pixSat = Math.min(1, Math.sqrt(dr * dr + dg * dg + db * db) / 0.42)
    const skin = skinWeight(r, g, b)
    let factor = Math.max(0, 1 + satMul * (1 - skin * 0.65) + vib * (1 - pixSat) * 0.85 * (1 - skin))
    if (sky) {
      const m = sky[pixel] / 255
      if (m > 0.01) {
        // Himmel: etwas dunkler, satter und mit mehr Zeichnung.
        y = y * (1 - 0.14 * m) - 0.04 * m * (y - 0.5)
        factor *= 1 + 0.28 * m
      }
    }
    factor *= keep
    dr *= factor
    dg *= factor
    db *= factor
    r = clamp01(y + dr)
    g = clamp01(y + dg)
    b = clamp01(y + db)
    output[index] = Math.round(r * 255)
    output[index + 1] = Math.round(g * 255)
    output[index + 2] = Math.round(b * 255)
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    histogram[Math.min(47, Math.max(0, Math.round(lum * 47)))] += 1
  }

  const peak = histogram.reduce((max, value) => Math.max(max, value), 1)
  return {
    pixels: output,
    histogram: histogram.map((value) => value / peak)
  }
}

export function sharpenSigma(width: number, height: number, radius: number): number {
  const base = Math.max(0.7, Math.min(2.2, Math.min(width, height) / 800))
  const t = Math.max(0, Math.min(100, radius)) / 100
  return Math.max(0.45, Math.min(4.5, base * (0.45 + t * 1.6)))
}

async function applyDetail(pixels: Buffer, width: number, height: number, edits: EditParams): Promise<Buffer> {
  const clarity = (edits.clarity ?? 0) / 100
  const sharpen = edits.sharpen / 100
  const noise = edits.noise / 100
  if (Math.abs(clarity) < 0.005 && sharpen < 0.005 && noise < 0.005) return pixels
  const sigma = sharpenSigma(width, height, edits.sharpenRadius ?? 40)
  const detailAmount = (edits.sharpenDetail ?? 50) / 100
  const masking = (edits.sharpenMask ?? 35) / 100
  const blurred = await sharp(pixels, { raw: { width, height, channels: 3 } }).blur(sigma).raw().toBuffer()
  const output = Buffer.allocUnsafe(pixels.length)
  for (let index = 0; index < pixels.length; index += 3) {
    const r = pixels[index] / 255
    const g = pixels[index + 1] / 255
    const b = pixels[index + 2] / 255
    const br = blurred[index] / 255
    const bg = blurred[index + 1] / 255
    const bb = blurred[index + 2] / 255
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const yb = 0.2126 * br + 0.7152 * bg + 0.0722 * bb
    const detail = y - yb
    const edge = Math.min(1, Math.abs(detail) / 0.07)
    const fine = edge * (0.35 + 0.65 * detailAmount) + (1 - edge) * detailAmount * 0.35
    const protect = Math.pow(Math.max(edge, 0.0001), masking * 3)
    const midtone = 1 - Math.min(1, Math.abs(y - 0.45) * 1.5)
    const delta =
      detail * (clarity * 0.8 * (0.4 + 0.6 * midtone) + sharpen * 0.95 * fine * protect) - detail * noise * 0.85 * (1 - edge)
    const scale = y > 0.002 ? clamp01(y + delta) / y : 1
    output[index] = Math.round(clamp01(r * scale) * 255)
    output[index + 1] = Math.round(clamp01(g * scale) * 255)
    output[index + 2] = Math.round(clamp01(b * scale) * 255)
  }
  return output
}

function skinWeight(red: number, green: number, blue: number): number {
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const delta = max - min
  if (delta < 0.045 || max === 0) return 0
  let hue = 0
  if (max === red) hue = ((green - blue) / delta) % 6
  else if (max === green) hue = (blue - red) / delta + 2
  else hue = (red - green) / delta + 4
  if (hue < 0) hue += 6
  const hueUnit = hue / 6
  const saturation = delta / max
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue
  const skinHue = hueUnit < 0.11 || hueUnit > 0.97
  if (!skinHue || saturation < 0.14 || saturation > 0.72 || luminance < 0.2 || luminance > 0.9) return 0
  return 0.72
}

function clamp01(value: number): number {
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)))
}
