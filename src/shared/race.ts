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
const HASH_LIMIT = 18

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
  const ordered = [...photos].sort((a, b) => (a.capturedAt ?? 0) - (b.capturedAt ?? 0) || a.id.localeCompare(b.id))
  const groups: string[][] = []
  let current: RacePhoto[] = []
  for (const photo of ordered) {
    const prev = current[current.length - 1]
    const closeInTime =
      prev &&
      photo.capturedAt != null &&
      prev.capturedAt != null &&
      photo.capturedAt - prev.capturedAt <= BURST_GAP_MS
    const similar = prev ? hammingHex(prev.hash, photo.hash) <= HASH_LIMIT : false
    if (prev && (closeInTime || similar) && (closeInTime || photo.capturedAt == null || prev.capturedAt == null)) {
      current.push(photo)
    } else {
      if (current.length) groups.push(current.map((item) => item.id))
      current = [photo]
    }
  }
  if (current.length) groups.push(current.map((item) => item.id))
  return groups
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
