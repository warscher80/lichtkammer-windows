import { cosine } from './search'
import type { EditParams } from './types'

export const STYLE_NEEDED = 20

export const STYLE_KEYS = [
  'exposure',
  'temperature',
  'tint',
  'contrast',
  'highlights',
  'shadows',
  'whites',
  'blacks',
  'saturation',
  'vibrance',
  'clarity'
] as const

export type StyleKey = (typeof STYLE_KEYS)[number]

export interface StyleFeatures {
  scene: string
  brightness: number
  warmth: number
  iso: number
  person: boolean
  embedding: number[]
}

export interface StyleSample extends StyleFeatures {
  photoId: string
  values: Record<StyleKey, number>
  preset: string | null
}

export interface StyleGuess {
  values: Record<StyleKey, number>
  preset: string | null
  neighbors: number
  scene: string
  why: string
}

export function styleProgress(count: number): string {
  return `Stil lernt: ${Math.min(count, STYLE_NEEDED)}/${STYLE_NEEDED}`
}

function distance(sample: StyleSample, features: StyleFeatures): number {
  const scenePenalty = sample.scene === features.scene ? 0 : 0.35
  const personPenalty = sample.person === features.person ? 0 : 0.15
  const light = Math.abs(sample.brightness - features.brightness)
  const warmth = Math.abs(sample.warmth - features.warmth) / 100
  const iso = Math.abs(Math.log((sample.iso || 100) + 1) - Math.log((features.iso || 100) + 1)) / 8
  const visual = sample.embedding.length > 0 && features.embedding.length > 0 ? 1 - cosine(sample.embedding, features.embedding) : 0.4
  return visual + scenePenalty + personPenalty + light + warmth + iso
}

export function predictStyle(samples: StyleSample[], features: StyleFeatures): StyleGuess | null {
  if (samples.length < STYLE_NEEDED) return null
  const ranked = samples
    .map((sample) => ({ sample, distance: distance(sample, features) }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 5)
  const weights = ranked.map((item) => 1 / (0.05 + item.distance))
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const values = {} as Record<StyleKey, number>
  for (const key of STYLE_KEYS) {
    values[key] = ranked.reduce((sum, item, index) => sum + item.sample.values[key] * weights[index], 0) / total
  }
  const presets = new Map<string, number>()
  ranked.forEach((item, index) => {
    if (!item.sample.preset) return
    presets.set(item.sample.preset, (presets.get(item.sample.preset) ?? 0) + weights[index])
  })
  let preset: string | null = null
  let best = 0
  for (const [name, weight] of presets) {
    if (weight > best) {
      preset = name
      best = weight
    }
  }
  const scene = features.scene
  const brighter = values.exposure >= 0.15 ? 'etwas heller' : values.exposure <= -0.15 ? 'etwas dunkler' : 'ähnlich hell'
  const warmer = values.temperature >= 8 ? 'wärmer' : values.temperature <= -8 ? 'kühler' : 'in der Farbe nah am Original'
  return {
    values,
    preset,
    neighbors: ranked.length,
    scene,
    why: `Wie bei ${ranked.length} ähnlichen Fotos (${sceneLabel(scene)}): ${brighter}, ${warmer}.`
  }
}

export function sceneLabel(scene: string): string {
  if (scene === 'portrait') return 'Porträt'
  if (scene === 'landscape') return 'Landschaft'
  if (scene === 'night') return 'Nacht'
  return 'Alltag'
}

export function applyGuess(base: EditParams, guess: StyleGuess): EditParams {
  const next = { ...base, ...guess.values }
  if (guess.preset) {
    next.preset = guess.preset
    next.presetStrength = base.presetStrength || 70
  }
  return next
}

export function sampleValues(edits: EditParams): Record<StyleKey, number> {
  const values = {} as Record<StyleKey, number>
  for (const key of STYLE_KEYS) values[key] = edits[key]
  return values
}
