import assert from 'node:assert/strict'
import { createWriteStream, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { decodeSensorRaw, readEmbeddedPreview } from '../src/main/engine/rawDecode'
import { applyLensCorrection, matchedLensName } from '../src/main/engine/lens'
import { analyzeFile, decodeRaw } from '../src/main/engine/process'
import { NEUTRAL_EDITS, sanitizeEdits } from '../src/shared/types'

const SAMPLES = [
  ['Canon-5D-Mark-IV.CR2', 'https://github.com/tellodaniel/revelraw-sample-raw-files/releases/download/v1/Canon-5D-Mark-IV.CR2'],
  ['Canon-EOS-R.CR3', 'https://github.com/tellodaniel/revelraw-sample-raw-files/releases/download/v1/Canon-EOS-R.CR3'],
  ['Nikon-Z6III.NEF', 'https://github.com/tellodaniel/revelraw-sample-raw-files/releases/download/v1/Nikon-Z6III.NEF'],
  ['Sony-a7III.ARW', 'https://github.com/tellodaniel/revelraw-sample-raw-files/releases/download/v1/Sony-a7III.ARW'],
  ['Fujifilm-X-T4.RAF', 'https://github.com/tellodaniel/revelraw-sample-raw-files/releases/download/v1/Fujifilm-X-T4.RAF'],
  ['Panasonic-G9.RW2', 'https://github.com/tellodaniel/revelraw-sample-raw-files/releases/download/v1/Panasonic-G9.RW2'],
  ['OM-System-OM-1.ORF', 'https://github.com/tellodaniel/revelraw-sample-raw-files/releases/download/v1/OM-System-OM-1.ORF'],
  ['Ricoh-GR-III.DNG', 'https://github.com/tellodaniel/revelraw-sample-raw-files/releases/download/v1/Ricoh-GR-III.DNG']
] as const

async function ensure(name: string, url: string): Promise<string> {
  const dir = join('scripts', '.cache', 'raw')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  if (existsSync(file)) return file
  const response = await fetch(url)
  if (!response.ok || !response.body) throw new Error(`Download fehlgeschlagen: ${name}`)
  await pipeline(Readable.fromWeb(response.body as never), createWriteStream(file))
  return file
}

async function main(): Promise<void> {
  const old = sanitizeEdits({})
  assert.equal(old.lensCorrection, true)
  assert.equal(old.lensCa, 100)
  assert.equal(sanitizeEdits({ lensCorrection: false }).lensCorrection, false)

  for (const [name, url] of SAMPLES) {
    const file = await ensure(name, url)
    const preview = await readEmbeddedPreview(file)
    assert.ok(preview && preview.length > 1000, `${name} hat eine eingebettete Vorschau`)
    const sensor = await decodeSensorRaw(file, 640)
    assert.ok(sensor.width > 100 && sensor.rgb.length === sensor.width * sensor.height * 3, `${name} entwickelt`)
    const analyzed = await analyzeFile(file)
    assert.equal(analyzed.developedFrom, 'sensor')
    assert.ok(analyzed.thumb.length > 100)
    console.log(`✓ ${name} ${sensor.camera} ${sensor.width}×${sensor.height}`)
  }

  const sony = await ensure(SAMPLES[3][0], SAMPLES[3][1])
  const decoded = await decodeRaw(sony, 800)
  assert.ok(decoded.lens?.lensModel, 'Sony-RAW nennt das Objektiv')
  assert.ok(matchedLensName(decoded.lens ?? null), `Profil für ${decoded.lens?.lensModel}`)
  const corrected = applyLensCorrection(decoded.data, decoded.width, decoded.height, decoded.lens ?? null, NEUTRAL_EDITS)
  let diff = 0
  for (let i = 0; i < decoded.data.length; i += 17) diff += Math.abs(decoded.data[i] - corrected[i])
  assert.ok(diff > 100, 'Objektivkorrektur verändert das Bild')
  const off = applyLensCorrection(decoded.data, decoded.width, decoded.height, decoded.lens ?? null, {
    ...NEUTRAL_EDITS,
    lensCorrection: false
  })
  assert.equal(off, decoded.data)
  console.log('RAW und Objektivkorrektur: ok')
}

void main()
