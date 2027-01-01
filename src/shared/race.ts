export interface RacePhoto {
  id: string
  capturedAt?: number | null
  hash: string
  sharpness: number
  score: number
}

export interface RaceScoreInput {
  subjectSharpness: number
  motion: number
  exposure: number
  eyesClosed: boolean
}

const BURST_GAP_MS = 2500
const HASH_LIMIT = 10

export function hammingHex(a: string, b: string): number {
  let distance = 0
  const left = BigInt(`0x${a || '0'}`)
  const right = BigInt(`0x${b || '0'}`)
  let bits = left ^ right
  while (bits > 0n) {
    distance += Number(bits & 1n)
    bits >>= 1n
  }
  return distance
}

/** Serien: kurze Zeitabstände und ähnliche Bilder gehören zusammen. */
export function groupBursts(photos: RacePhoto[]): string[][] {
  const parent = new Map(photos.map((photo) => [photo.id, photo.id]))
  const find = (id: string): string => {
    let root = id
    while (parent.get(root) !== root) root = parent.get(root) as string
    return root
  }
  const union = (a: string, b: string): void => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(ra, rb)
  }
  for (let i = 0; i < photos.length; i += 1) {
    for (let j = i + 1; j < photos.length; j += 1) {
      const a = photos[i]
      const b = photos[j]
      const similar = hammingHex(a.hash, b.hash) <= HASH_LIMIT
      const closeInTime =
        a.capturedAt != null && b.capturedAt != null && Math.abs(a.capturedAt - b.capturedAt) <= BURST_GAP_MS
      if (similar || (closeInTime && hammingHex(a.hash, b.hash) <= HASH_LIMIT + 6)) union(a.id, b.id)
    }
  }
  const groups = new Map<string, string[]>()
  for (const photo of photos) {
    const root = find(photo.id)
    const list = groups.get(root)
    if (list) list.push(photo.id)
    else groups.set(root, [photo.id])
  }
  return [...groups.values()]
}

export function raceScore(input: RaceScoreInput): number {
  const sharp = clamp(input.subjectSharpness, 0, 100)
  const motionPenalty = clamp(input.motion, 0, 100) * 0.25
  const exposurePenalty = clamp(input.exposure, 0, 100) * 0.2
  const eyes = input.eyesClosed ? 18 : 0
  return Math.round(clamp(sharp - motionPenalty - exposurePenalty - eyes, 0, 100))
}

export function pickBurst(photos: RacePhoto[]): { favoriteId: string; rejectIds: string[] } {
  const ranked = [...photos].sort((a, b) => b.score - a.score || b.sharpness - a.sharpness)
  const favorite = ranked[0]
  const rejectIds = ranked
    .slice(1)
    .filter((photo) => photo.score < favorite.score - 8 || photo.score < 35)
    .map((photo) => photo.id)
  return { favoriteId: favorite.id, rejectIds }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
