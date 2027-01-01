import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EditParams } from '../../shared/types'

export interface LensShot {
  cameraMake: string
  cameraModel: string
  lensModel: string
  focal: number
  aperture: number
}

interface Distortion {
  model: 'ptlens' | 'poly3' | 'poly5'
  focal: number
  a: number
  b: number
  c: number
}

interface Vignette {
  focal: number
  aperture: number
  k1: number
  k2: number
  k3: number
}

interface Tca {
  focal: number
  vr: number
  vb: number
}

interface LensProfile {
  maker: string
  model: string
  crop: number
  distortion: Distortion[]
  vignette: Vignette[]
  tca: Tca[]
}

interface CameraProfile {
  maker: string
  model: string
  crop: number
}

let cameras: CameraProfile[] | null = null
let lenses: LensProfile[] | null = null

function dbDirectory(): string {
  const candidates = [
    join(process.cwd(), 'resources', 'lensfun'),
    join(process.resourcesPath ?? '', 'lensfun'),
    join(__dirname, '../../resources/lensfun')
  ]
  return candidates.find((dir) => dir && existsSync(dir)) ?? candidates[0]
}

function attr(tag: string, name: string): string {
  const match = tag.match(new RegExp(`${name}="([^"]*)"`))
  return match?.[1] ?? ''
}

function num(tag: string, name: string, fallback = 0): number {
  const value = Number(attr(tag, name))
  return Number.isFinite(value) ? value : fallback
}

function text(block: string, tag: string): string {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`))
  return match?.[1]?.trim() ?? ''
}

function loadDatabase(): void {
  if (cameras && lenses) return
  cameras = []
  lenses = []
  const dir = dbDirectory()
  if (!existsSync(dir)) return
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.xml')) continue
    const xml = readFileSync(join(dir, file), 'utf8')
    for (const block of xml.split('<camera>').slice(1)) {
      const body = block.split('</camera>')[0]
      cameras.push({
        maker: text(body, 'maker'),
        model: text(body, 'model'),
        crop: Number(text(body, 'cropfactor')) || 1
      })
    }
    for (const block of xml.split('<lens>').slice(1)) {
      const body = block.split('</lens>')[0]
      const profile: LensProfile = {
        maker: text(body, 'maker'),
        model: text(body, 'model'),
        crop: Number(text(body, 'cropfactor')) || 1,
        distortion: [],
        vignette: [],
        tca: []
      }
      for (const tag of body.match(/<distortion\b[^/]*\/>/g) ?? []) {
        const model = attr(tag, 'model')
        if (model !== 'ptlens' && model !== 'poly3' && model !== 'poly5') continue
        profile.distortion.push({
          model,
          focal: num(tag, 'focal'),
          a: num(tag, model === 'poly3' ? 'k1' : 'a'),
          b: num(tag, model === 'poly5' ? 'k2' : 'b'),
          c: num(tag, 'c')
        })
      }
      for (const tag of body.match(/<vignetting\b[^/]*\/>/g) ?? []) {
        if (attr(tag, 'model') !== 'pa') continue
        profile.vignette.push({
          focal: num(tag, 'focal'),
          aperture: num(tag, 'aperture', 8),
          k1: num(tag, 'k1'),
          k2: num(tag, 'k2'),
          k3: num(tag, 'k3')
        })
      }
      for (const tag of body.match(/<tca\b[^/]*\/>/g) ?? []) {
        profile.tca.push({
          focal: num(tag, 'focal'),
          vr: num(tag, 'vr', 1) || 1,
          vb: num(tag, 'vb', 1) || 1
        })
      }
      lenses.push(profile)
    }
  }
}

function norm(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

function findCamera(shot: LensShot): CameraProfile | null {
  loadDatabase()
  const model = norm(shot.cameraModel)
  const make = norm(shot.cameraMake)
  return (
    cameras?.find((camera) => norm(camera.model) === model || model.includes(norm(camera.model))) ??
    cameras?.find((camera) => make && norm(camera.maker) === make && model.includes(norm(camera.model))) ??
    null
  )
}

function findLens(shot: LensShot): LensProfile | null {
  loadDatabase()
  const wanted = norm(shot.lensModel)
  if (!wanted) return null
  const exact = lenses?.find((lens) => norm(lens.model) === wanted)
  if (exact) return exact
  return lenses?.find((lens) => wanted.includes(norm(lens.model)) || norm(lens.model).includes(wanted)) ?? null
}

function nearest<T extends { focal: number }>(items: T[], focal: number): T | null {
  if (items.length === 0) return null
  return items.reduce((best, item) => (Math.abs(item.focal - focal) < Math.abs(best.focal - focal) ? item : best))
}

export function lensKey(edits: EditParams): string {
  return `${edits.lensCorrection ? 1 : 0}:${edits.lensDistortion}:${edits.lensVignette}:${edits.lensCa}`
}

export function applyLensCorrection(
  pixels: Buffer,
  width: number,
  height: number,
  shot: LensShot | null,
  edits: EditParams
): Buffer {
  if (!edits.lensCorrection) return pixels
  const camera = shot ? findCamera(shot) : null
  const lens = shot ? findLens(shot) : null
  const focal = shot?.focal || 50
  const crop = camera?.crop || lens?.crop || 1
  const distortion = lens ? nearest(lens.distortion, focal) : null
  const vignette = lens
    ? lens.vignette
        .filter((item) => Math.abs(item.focal - focal) < 3)
        .sort((a, b) => Math.abs(a.aperture - (shot?.aperture || 8)) - Math.abs(b.aperture - (shot?.aperture || 8)))[0] ??
      nearest(lens.vignette, focal)
    : null
  const tca = lens ? nearest(lens.tca, focal) : null
  const manualDist = (edits.lensDistortion ?? 0) / 100
  const manualVig = (edits.lensVignette ?? 0) / 100
  const caAmount = (edits.lensCa ?? 100) / 100
  if (!distortion && !vignette && !tca && Math.abs(manualDist) < 0.01 && Math.abs(manualVig) < 0.01) return pixels

  const normScale = Math.hypot(36, 24) / crop / Math.hypot(width + 1, height + 1) / Math.max(1, focal)
  const cx = (width - 1) / 2
  const cy = (height - 1) / 2
  const out = Buffer.allocUnsafe(pixels.length)

  const sample = (x: number, y: number, channel: number): number => {
    x = Math.max(0, Math.min(width - 1, x))
    y = Math.max(0, Math.min(height - 1, y))
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    const x1 = Math.min(width - 1, x0 + 1)
    const y1 = Math.min(height - 1, y0 + 1)
    const fx = x - x0
    const fy = y - y0
    const i00 = (y0 * width + x0) * 3 + channel
    const i10 = (y0 * width + x1) * 3 + channel
    const i01 = (y1 * width + x0) * 3 + channel
    const i11 = (y1 * width + x1) * 3 + channel
    return (
      pixels[i00] * (1 - fx) * (1 - fy) +
      pixels[i10] * fx * (1 - fy) +
      pixels[i01] * (1 - fx) * fy +
      pixels[i11] * fx * fy
    )
  }

  const aspect = width / Math.max(1, height)
  const hugin = focal / (Math.hypot(36, 24) / crop / Math.hypot(aspect, 1) / 2)
  let da = 0
  let db = 0
  let dc = 0
  if (distortion?.model === 'ptlens') {
    const d = 1 - distortion.a - distortion.b - distortion.c
    da = (distortion.a * hugin ** 3) / d ** 4
    db = (distortion.b * hugin ** 2) / d ** 3
    dc = (distortion.c * hugin) / d ** 2
  } else if (distortion?.model === 'poly3') {
    const d = 1 - distortion.a
    db = (distortion.a * hugin ** 2) / d ** 3
  } else if (distortion?.model === 'poly5') {
    db = distortion.a * hugin ** 2
    da = distortion.b * hugin ** 4
  }

  const distortRaw = (nx: number, ny: number): [number, number] => {
    const r = Math.hypot(nx, ny)
    if (r < 1e-6) return [nx, ny]
    let scale = 1
    if (distortion?.model === 'ptlens') scale = da * r * r * r + db * r * r + dc * r + 1
    else if (distortion?.model === 'poly3') scale = 1 + db * r * r
    else if (distortion?.model === 'poly5') scale = 1 + db * r * r + da * r * r * r * r
    scale += manualDist * 0.15 * r * r
    return [nx * scale, ny * scale]
  }

  // So weit hineinzoomen, dass die Korrektur keine leeren Ränder zieht.
  let fill = 1
  const corners: [number, number][] = [
    [-cx * normScale, -cy * normScale],
    [cx * normScale, -cy * normScale],
    [-cx * normScale, cy * normScale],
    [cx * normScale, cy * normScale]
  ]
  for (let step = 0; step < 12; step += 1) {
    const trial = 1 - step * 0.01
    const inside = corners.every(([nx, ny]) => {
      const [dx, dy] = distortRaw(nx * trial, ny * trial)
      const sx = cx + dx / normScale
      const sy = cy + dy / normScale
      return sx >= 0 && sy >= 0 && sx <= width - 1 && sy <= height - 1
    })
    if (inside) {
      fill = trial
      break
    }
    fill = trial
  }

  const distort = (nx: number, ny: number): [number, number] => distortRaw(nx * fill, ny * fill)

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const nx = (x - cx) * normScale
      const ny = (y - cy) * normScale
      const [dx, dy] = distort(nx, ny)
      const r = Math.hypot(nx, ny)
      const vig = vignette ? 1 + vignette.k1 * r * r + vignette.k2 * r ** 4 + vignette.k3 * r ** 6 : 1
      const gain = Math.max(0.2, vig) * (1 + manualVig * 0.8 * r * r)
      const vr = tca ? 1 + (tca.vr - 1) * caAmount : 1
      const vb = tca ? 1 + (tca.vb - 1) * caAmount : 1
      const sx = cx + dx / normScale
      const sy = cy + dy / normScale
      const i = (y * width + x) * 3
      out[i] = clampByte(sample(cx + (sx - cx) * vr, cy + (sy - cy) * vr, 0) / gain)
      out[i + 1] = clampByte(sample(sx, sy, 1) / gain)
      out[i + 2] = clampByte(sample(cx + (sx - cx) * vb, cy + (sy - cy) * vb, 2) / gain)
    }
  }
  return out
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)))
}

export function matchedLensName(shot: LensShot | null): string | null {
  if (!shot) return null
  return findLens(shot)?.model ?? null
}
