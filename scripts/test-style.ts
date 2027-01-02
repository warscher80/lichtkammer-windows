import assert from 'node:assert/strict'
import { applyGuess, predictStyle, STYLE_KEYS, STYLE_NEEDED, styleProgress, type StyleSample } from '../src/shared/style'
import { NEUTRAL_EDITS } from '../src/shared/types'

assert.equal(styleProgress(12), 'Stil lernt: 12/20')
assert.equal(predictStyle([], { scene: 'landscape', brightness: 0.4, warmth: 0, iso: 100, person: false, embedding: [1, 0] }), null)

function sample(index: number, exposure: number, scene: string): StyleSample {
  const values = {} as StyleSample['values']
  for (const key of STYLE_KEYS) values[key] = 0
  values.exposure = exposure
  values.temperature = scene === 'landscape' ? 18 : -6
  return {
    photoId: String(index),
    scene,
    brightness: scene === 'landscape' ? 0.45 : 0.3,
    warmth: scene === 'landscape' ? 12 : -4,
    iso: 200,
    person: scene === 'portrait',
    embedding: scene === 'landscape' ? [1, 0, 0] : [0, 1, 0],
    values,
    preset: scene === 'landscape' ? 'landschaft' : 'portraet'
  }
}

const samples = Array.from({ length: STYLE_NEEDED }, (_, index) => sample(index, index < 10 ? 0.4 : -0.2, index < 10 ? 'landscape' : 'portrait'))
const landscape = predictStyle(samples, { scene: 'landscape', brightness: 0.46, warmth: 10, iso: 200, person: false, embedding: [0.98, 0.02, 0] })
assert.ok(landscape)
assert.ok(landscape.values.exposure > 0.2)
assert.equal(landscape.preset, 'landschaft')
assert.match(landscape.why, /Landschaft/)

const portrait = predictStyle(samples, { scene: 'portrait', brightness: 0.3, warmth: -4, iso: 200, person: true, embedding: [0.02, 0.98, 0] })
assert.ok(portrait)
assert.ok(portrait.values.exposure < 0)
assert.equal(portrait.preset, 'portraet')

const applied = applyGuess(NEUTRAL_EDITS, landscape)
assert.equal(applied.preset, 'landschaft')

const started = Date.now()
for (let i = 0; i < 2000; i += 1) predictStyle(samples, { scene: 'landscape', brightness: 0.4, warmth: 0, iso: 100, person: false, embedding: [1, 0, 0] })
assert.ok(Date.now() - started < 500, 'Stil für viele Fotos muss schnell bleiben')
console.log('Stil ok', landscape.values.exposure.toFixed(2), portrait.values.exposure.toFixed(2))
