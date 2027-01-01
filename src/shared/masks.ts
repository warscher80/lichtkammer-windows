/** Lokale Masken: Himmel, Motiv, Hintergrund, Pinsel. Alles nicht-destruktiv. */

export type MaskKind = 'sky' | 'subject' | 'background' | 'brush'
export type BrushMode = 'add' | 'erase'

export interface MaskAdjustments {
  exposure: number
  contrast: number
  highlights: number
  shadows: number
  temperature: number
  tint: number
  saturation: number
  clarity: number
  sharpen: number
}

export interface BrushPoint {
  x: number
  y: number
}

export interface BrushStroke {
  mode: BrushMode
  /** Radius relativ zur kurzen Bildkante, 0.005–0.25. */
  radius: number
  points: BrushPoint[]
}

export interface PhotoMask {
  id: string
  kind: MaskKind
  name: string
  visible: boolean
  overlay: boolean
  /** Weiche Kante, 0–100. */
  feather: number
  adjustments: MaskAdjustments
  strokes: BrushStroke[]
}

export const MASK_ADJUST_KEYS: (keyof MaskAdjustments)[] = [
  'exposure',
  'contrast',
  'highlights',
  'shadows',
  'temperature',
  'tint',
  'saturation',
  'clarity',
  'sharpen'
]

export const NEUTRAL_MASK_ADJUSTMENTS: MaskAdjustments = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  clarity: 0,
  sharpen: 0
}

export const MASK_KIND_LABEL: Record<MaskKind, string> = {
  sky: 'Himmel',
  subject: 'Person',
  background: 'Hintergrund',
  brush: 'Pinsel'
}

export function defaultMaskName(kind: MaskKind, existing: PhotoMask[]): string {
  const base = MASK_KIND_LABEL[kind]
  const count = existing.filter((mask) => mask.kind === kind).length
  return count === 0 ? base : `${base} ${count + 1}`
}

export function createMask(kind: MaskKind, existing: PhotoMask[], id: string): PhotoMask {
  return {
    id,
    kind,
    name: defaultMaskName(kind, existing),
    visible: true,
    overlay: true,
    feather: kind === 'brush' ? 40 : 28,
    adjustments: { ...NEUTRAL_MASK_ADJUSTMENTS },
    strokes: []
  }
}

export function cloneMask(mask: PhotoMask): PhotoMask {
  return {
    ...mask,
    adjustments: { ...mask.adjustments },
    strokes: mask.strokes.map((stroke) => ({
      ...stroke,
      points: stroke.points.map((point) => ({ ...point }))
    }))
  }
}

export function cloneMasks(masks: PhotoMask[] | undefined): PhotoMask[] {
  return (masks ?? []).map(cloneMask)
}

export function maskListKey(masks: PhotoMask[] | undefined): string {
  if (!masks || masks.length === 0) return ''
  return masks
    .map((mask) =>
      [
        mask.id,
        mask.kind,
        mask.name,
        mask.visible ? 1 : 0,
        mask.overlay ? 1 : 0,
        mask.feather,
        MASK_ADJUST_KEYS.map((key) => mask.adjustments[key]).join(':'),
        mask.strokes
          .map((stroke) => `${stroke.mode}:${stroke.radius}:${stroke.points.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(';')}`)
          .join('|')
      ].join(',')
    )
    .join('/')
}

export function hasActiveMasks(masks: PhotoMask[] | undefined): boolean {
  return Boolean(masks?.some((mask) => mask.visible && (mask.kind === 'brush' ? mask.strokes.length > 0 : true)))
}

export function sanitizeMaskAdjustments(input: unknown): MaskAdjustments {
  const source = isRecord(input) ? input : {}
  const next = { ...NEUTRAL_MASK_ADJUSTMENTS }
  next.exposure = clampNumber(source.exposure, -3, 3, 0)
  next.exposure = Math.round(next.exposure * 20) / 20
  for (const key of MASK_ADJUST_KEYS) {
    if (key === 'exposure') continue
    const min = key === 'sharpen' ? 0 : -100
    next[key] = Math.round(clampNumber(source[key], min, 100, 0))
  }
  return next
}

export function sanitizeMasks(input: unknown): PhotoMask[] {
  if (!Array.isArray(input)) return []
  const masks: PhotoMask[] = []
  for (const item of input.slice(0, 24)) {
    if (!isRecord(item)) continue
    const kind = item.kind
    if (kind !== 'sky' && kind !== 'subject' && kind !== 'background' && kind !== 'brush') continue
    const id = typeof item.id === 'string' && item.id.length > 0 && item.id.length < 80 ? item.id : `mask-${masks.length + 1}`
    const name =
      typeof item.name === 'string' && item.name.trim().length > 0 ? item.name.trim().slice(0, 40) : MASK_KIND_LABEL[kind]
    masks.push({
      id,
      kind,
      name,
      visible: item.visible !== false,
      overlay: item.overlay !== false,
      feather: Math.round(clampNumber(item.feather, 0, 100, 28)),
      adjustments: sanitizeMaskAdjustments(item.adjustments),
      strokes: kind === 'brush' ? sanitizeStrokes(item.strokes) : []
    })
  }
  return masks
}

function sanitizeStrokes(input: unknown): BrushStroke[] {
  if (!Array.isArray(input)) return []
  const strokes: BrushStroke[] = []
  for (const item of input.slice(0, 400)) {
    if (!isRecord(item)) continue
    const mode = item.mode === 'erase' ? 'erase' : 'add'
    const radius = clampNumber(item.radius, 0.005, 0.25, 0.04)
    const points: BrushPoint[] = []
    if (Array.isArray(item.points)) {
      for (const point of item.points.slice(0, 4000)) {
        if (!isRecord(point)) continue
        points.push({
          x: clampNumber(point.x, 0, 1, 0),
          y: clampNumber(point.y, 0, 1, 0)
        })
      }
    }
    if (points.length > 0) strokes.push({ mode, radius, points })
  }
  return strokes
}

export function invertMask(source: Uint8Array | Uint8ClampedArray | Buffer): Uint8Array {
  const out = new Uint8Array(source.length)
  for (let i = 0; i < source.length; i += 1) out[i] = 255 - source[i]
  return out
}

export function upsampleMask(
  source: Uint8Array | Uint8ClampedArray | Buffer,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8Array {
  if (srcW === dstW && srcH === dstH) return Uint8Array.from(source)
  const out = new Uint8Array(dstW * dstH)
  const xScale = srcW / dstW
  const yScale = srcH / dstH
  for (let y = 0; y < dstH; y += 1) {
    const sy = Math.min(srcH - 1, (y + 0.5) * yScale - 0.5)
    const y0 = Math.max(0, Math.floor(sy))
    const y1 = Math.min(srcH - 1, y0 + 1)
    const fy = sy - y0
    for (let x = 0; x < dstW; x += 1) {
      const sx = Math.min(srcW - 1, (x + 0.5) * xScale - 0.5)
      const x0 = Math.max(0, Math.floor(sx))
      const x1 = Math.min(srcW - 1, x0 + 1)
      const fx = sx - x0
      const v00 = source[y0 * srcW + x0]
      const v10 = source[y0 * srcW + x1]
      const v01 = source[y1 * srcW + x0]
      const v11 = source[y1 * srcW + x1]
      const top = v00 + (v10 - v00) * fx
      const bot = v01 + (v11 - v01) * fx
      out[y * dstW + x] = Math.round(top + (bot - top) * fy)
    }
  }
  return out
}

/** Kantenbewusste Verfeinerung: Maske folgt Helligkeitskanten des Fotos. */
export function refineMaskEdges(
  mask: Uint8Array,
  rgb: Uint8Array | Buffer,
  width: number,
  height: number,
  radius = 2
): Uint8Array {
  const out = new Uint8Array(mask.length)
  const r = Math.max(1, radius)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x
      const luma = sampleLuma(rgb, i)
      let sum = 0
      let weight = 0
      for (let dy = -r; dy <= r; dy += 1) {
        const yy = y + dy
        if (yy < 0 || yy >= height) continue
        for (let dx = -r; dx <= r; dx += 1) {
          const xx = x + dx
          if (xx < 0 || xx >= width) continue
          const j = yy * width + xx
          const dist = dx * dx + dy * dy
          const color = Math.abs(sampleLuma(rgb, j) - luma)
          const w = Math.exp(-dist / (2 * r * r) - color * color * 18)
          sum += mask[j] * w
          weight += w
        }
      }
      out[i] = weight > 0 ? Math.round(sum / weight) : mask[i]
    }
  }
  return out
}

export function featherMask(mask: Uint8Array, width: number, height: number, feather: number): Uint8Array {
  const amount = Math.max(0, Math.min(100, feather))
  if (amount < 1) return mask
  const radius = Math.max(1, Math.round((Math.min(width, height) * amount) / 700))
  return boxBlurGray(boxBlurGray(mask, width, height, radius), width, height, radius)
}

export function rasterizeBrush(
  strokes: BrushStroke[],
  width: number,
  height: number,
  feather: number
): Uint8Array {
  const mask = new Uint8Array(width * height)
  const shortEdge = Math.min(width, height)
  for (const stroke of strokes) {
    const radius = Math.max(1, stroke.radius * shortEdge)
    const value = stroke.mode === 'erase' ? 0 : 255
    if (stroke.points.length === 1) {
      stamp(mask, width, height, stroke.points[0], radius, value, stroke.mode === 'erase')
      continue
    }
    for (let i = 1; i < stroke.points.length; i += 1) {
      const a = stroke.points[i - 1]
      const b = stroke.points[i]
      const dx = (b.x - a.x) * width
      const dy = (b.y - a.y) * height
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / Math.max(1, radius * 0.35)))
      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps
        stamp(
          mask,
          width,
          height,
          { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t },
          radius,
          value,
          stroke.mode === 'erase'
        )
      }
    }
  }
  return featherMask(mask, width, height, feather)
}

function stamp(
  mask: Uint8Array,
  width: number,
  height: number,
  point: BrushPoint,
  radius: number,
  value: number,
  erase: boolean
): void {
  const cx = point.x * (width - 1)
  const cy = point.y * (height - 1)
  const r = Math.ceil(radius)
  const x0 = Math.max(0, Math.floor(cx - r))
  const x1 = Math.min(width - 1, Math.ceil(cx + r))
  const y0 = Math.max(0, Math.floor(cy - r))
  const y1 = Math.min(height - 1, Math.ceil(cy + r))
  const inner = radius * 0.55
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const d = Math.hypot(x - cx, y - cy)
      if (d > radius) continue
      const edge = d <= inner ? 1 : 1 - (d - inner) / Math.max(0.001, radius - inner)
      const i = y * width + x
      if (erase) mask[i] = Math.round(mask[i] * (1 - edge))
      else mask[i] = Math.max(mask[i], Math.round(value * edge))
    }
  }
}

/** Farbe, Lage und Struktur: Himmel sitzt oben, ist glatt und oft blau oder hellgrau. */
export function detectSkyMask(rgb: Uint8Array | Buffer, width: number, height: number): Uint8Array {
  const count = width * height
  const luma = new Float32Array(count)
  const candidate = new Uint8Array(count)
  const blueLimit = Math.floor(height * 0.88)
  const greyLimit = Math.floor(height * 0.55)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x
      const r = rgb[i * 3] / 255
      const g = rgb[i * 3 + 1] / 255
      const b = rgb[i * 3 + 2] / 255
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
      luma[i] = l
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      const sat = max === 0 ? 0 : (max - min) / max
      const blue = b > r * 1.06 && b >= g * 0.88 && l > 0.28 && sat > 0.08 && y < blueLimit
      const grey = l > 0.66 && sat < 0.16 && y < greyLimit
      const warmSky = r > 0.45 && g > 0.32 && b < r * 0.95 && l > 0.4 && sat > 0.12 && sat < 0.55 && y < greyLimit
      candidate[i] = blue || grey || warmSky ? 1 : 0
    }
  }
  if (width > 2 && height > 2) {
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const i = y * width + x
        if (!candidate[i]) continue
        const lap = Math.abs(4 * luma[i] - luma[i - 1] - luma[i + 1] - luma[i - width] - luma[i + width])
        if (lap > 0.09) candidate[i] = 0
      }
    }
  }
  const visited = new Uint8Array(count)
  const queue: number[] = []
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < Math.min(2, height); y += 1) {
      const i = y * width + x
      if (candidate[i] && !visited[i]) {
        visited[i] = 1
        queue.push(i)
      }
    }
  }
  let head = 0
  while (head < queue.length) {
    const i = queue[head]
    head += 1
    const x = i % width
    const y = (i / width) | 0
    const neighbors = [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1]
    for (const n of neighbors) {
      if (n >= 0 && candidate[n] && !visited[n]) {
        visited[n] = 1
        queue.push(n)
      }
    }
  }
  const values = new Uint8Array(count)
  if (queue.length < count * 0.03) return values
  for (const i of queue) values[i] = 255
  return featherMask(values, width, height, 36)
}

export function applyMaskedAdjustments(
  pixels: Buffer,
  width: number,
  height: number,
  mask: Uint8Array,
  adjustments: MaskAdjustments
): Buffer {
  if (isNeutralAdjustments(adjustments)) return pixels
  const adjusted = applyLocalColor(pixels, adjustments)
  const detailed = applyLocalDetail(adjusted, width, height, adjustments)
  const out = Buffer.allocUnsafe(pixels.length)
  for (let i = 0, p = 0; i < mask.length; i += 1, p += 3) {
    const m = mask[i] / 255
    if (m <= 0.001) {
      out[p] = pixels[p]
      out[p + 1] = pixels[p + 1]
      out[p + 2] = pixels[p + 2]
    } else if (m >= 0.999) {
      out[p] = detailed[p]
      out[p + 1] = detailed[p + 1]
      out[p + 2] = detailed[p + 2]
    } else {
      out[p] = Math.round(pixels[p] * (1 - m) + detailed[p] * m)
      out[p + 1] = Math.round(pixels[p + 1] * (1 - m) + detailed[p + 1] * m)
      out[p + 2] = Math.round(pixels[p + 2] * (1 - m) + detailed[p + 2] * m)
    }
  }
  return out
}

export function overlayMask(
  pixels: Buffer,
  mask: Uint8Array,
  color: [number, number, number] = [224, 92, 78]
): Buffer {
  const out = Buffer.from(pixels)
  for (let i = 0, p = 0; i < mask.length; i += 1, p += 3) {
    const m = (mask[i] / 255) * 0.45
    if (m <= 0.01) continue
    out[p] = Math.round(out[p] * (1 - m) + color[0] * m)
    out[p + 1] = Math.round(out[p + 1] * (1 - m) + color[1] * m)
    out[p + 2] = Math.round(out[p + 2] * (1 - m) + color[2] * m)
  }
  return out
}

export function isNeutralAdjustments(adjustments: MaskAdjustments): boolean {
  return MASK_ADJUST_KEYS.every((key) => Math.abs(adjustments[key]) < (key === 'exposure' ? 0.001 : 0.5))
}

const LINEAR = new Float32Array(256)
for (let value = 0; value < 256; value += 1) {
  const channel = value / 255
  LINEAR[value] = channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)
}

function applyLocalColor(pixels: Buffer, edits: MaskAdjustments): Buffer {
  const lutR = buildMaskChannelLut(edits, 'r')
  const lutG = buildMaskChannelLut(edits, 'g')
  const lutB = buildMaskChannelLut(edits, 'b')
  const output = Buffer.allocUnsafe(pixels.length)
  const satMul = edits.saturation / 100
  for (let index = 0; index < pixels.length; index += 3) {
    let r = lutR[pixels[index]] / 255
    let g = lutG[pixels[index + 1]] / 255
    let b = lutB[pixels[index + 2]] / 255
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const dr = r - y
    const dg = g - y
    const db = b - y
    const factor = Math.max(0, 1 + satMul)
    r = clamp01(y + dr * factor)
    g = clamp01(y + dg * factor)
    b = clamp01(y + db * factor)
    output[index] = Math.round(r * 255)
    output[index + 1] = Math.round(g * 255)
    output[index + 2] = Math.round(b * 255)
  }
  return output
}

export function buildMaskChannelLut(edits: MaskAdjustments, channel: 'r' | 'g' | 'b'): Uint8ClampedArray {
  const temperature = edits.temperature / 100
  const tint = edits.tint / 100
  const exposure = Math.pow(2, edits.exposure)
  let gain = exposure
  if (channel === 'r') gain *= (1 + temperature * 0.5) * (1 + Math.max(0, tint) * 0.08)
  if (channel === 'g') gain *= 1 - tint * 0.2
  if (channel === 'b') gain *= (1 - temperature * 0.5) * (1 + Math.max(0, tint) * 0.08)
  if (tint < 0 && channel !== 'g') gain *= 1 + tint * 0.04
  const shadow = edits.shadows / 100
  const highlight = edits.highlights / 100
  const contrast = 1 + edits.contrast / 100
  const lut = new Uint8ClampedArray(256)
  for (let value = 0; value < 256; value += 1) {
    let linear = clamp01(LINEAR[value] * gain)
    let encoded = linearToSrgb(linear)
    encoded = encoded + shadow * Math.pow(1 - encoded, 2) * 0.75
    encoded = encoded + highlight * encoded * encoded * 0.7
    encoded = (clamp01(encoded) - 0.5) * contrast + 0.5
    lut[value] = Math.round(clamp01(encoded) * 255)
  }
  return lut
}

function applyLocalDetail(pixels: Buffer, width: number, height: number, edits: MaskAdjustments): Buffer {
  const clarity = edits.clarity / 100
  const sharpen = edits.sharpen / 100
  if (Math.abs(clarity) < 0.005 && sharpen < 0.005) return pixels
  const radius = Math.max(1, Math.round(Math.min(width, height) / 280))
  const blurred = boxBlurRgb(pixels, width, height, radius)
  const output = Buffer.allocUnsafe(pixels.length)
  for (let index = 0; index < pixels.length; index += 3) {
    const r = pixels[index] / 255
    const g = pixels[index + 1] / 255
    const b = pixels[index + 2] / 255
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const yb = 0.2126 * (blurred[index] / 255) + 0.7152 * (blurred[index + 1] / 255) + 0.0722 * (blurred[index + 2] / 255)
    const detail = y - yb
    const edge = Math.min(1, Math.abs(detail) / 0.07)
    const midtone = 1 - Math.min(1, Math.abs(y - 0.45) * 1.5)
    const delta = detail * (clarity * 0.8 * (0.4 + 0.6 * midtone) + sharpen * 0.95 * edge)
    const scale = y > 0.002 ? clamp01(y + delta) / y : 1
    output[index] = Math.round(clamp01(r * scale) * 255)
    output[index + 1] = Math.round(clamp01(g * scale) * 255)
    output[index + 2] = Math.round(clamp01(b * scale) * 255)
  }
  return output
}

function boxBlurGray(input: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const temp = new Uint8Array(input.length)
  const output = new Uint8Array(input.length)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0
      let n = 0
      for (let dx = -radius; dx <= radius; dx += 1) {
        const xx = x + dx
        if (xx >= 0 && xx < width) {
          sum += input[y * width + xx]
          n += 1
        }
      }
      temp[y * width + x] = Math.round(sum / n)
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0
      let n = 0
      for (let dy = -radius; dy <= radius; dy += 1) {
        const yy = y + dy
        if (yy >= 0 && yy < height) {
          sum += temp[yy * width + x]
          n += 1
        }
      }
      output[y * width + x] = Math.round(sum / n)
    }
  }
  return output
}

function boxBlurRgb(pixels: Buffer, width: number, height: number, radius: number): Buffer {
  const temp = Buffer.allocUnsafe(pixels.length)
  const output = Buffer.allocUnsafe(pixels.length)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0
      let g = 0
      let b = 0
      let n = 0
      for (let dx = -radius; dx <= radius; dx += 1) {
        const xx = x + dx
        if (xx < 0 || xx >= width) continue
        const i = (y * width + xx) * 3
        r += pixels[i]
        g += pixels[i + 1]
        b += pixels[i + 2]
        n += 1
      }
      const o = (y * width + x) * 3
      temp[o] = Math.round(r / n)
      temp[o + 1] = Math.round(g / n)
      temp[o + 2] = Math.round(b / n)
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0
      let g = 0
      let b = 0
      let n = 0
      for (let dy = -radius; dy <= radius; dy += 1) {
        const yy = y + dy
        if (yy < 0 || yy >= height) continue
        const i = (yy * width + x) * 3
        r += temp[i]
        g += temp[i + 1]
        b += temp[i + 2]
        n += 1
      }
      const o = (y * width + x) * 3
      output[o] = Math.round(r / n)
      output[o + 1] = Math.round(g / n)
      output[o + 2] = Math.round(b / n)
    }
  }
  return output
}

function sampleLuma(rgb: Uint8Array | Buffer, pixel: number): number {
  const i = pixel * 3
  return (0.2126 * rgb[i] + 0.7152 * rgb[i + 1] + 0.0722 * rgb[i + 2]) / 255
}

function linearToSrgb(value: number): number {
  if (value <= 0.0031308) return 12.92 * value
  return 1.055 * Math.pow(value, 1 / 2.4) - 0.055
}

function clamp01(value: number): number {
  if (value < 0) return 0
  if (value > 1) return 1
  return value
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
