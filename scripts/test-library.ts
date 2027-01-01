import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CatalogDb } from '../src/main/catalogDb'
import { EMPTY_FILTER, filterPhotos, matchesFilter } from '../src/shared/library'
import { NEUTRAL_EDITS, type PhotoRecord } from '../src/shared/types'

function photo(partial: Partial<PhotoRecord> & { id: string }): PhotoRecord {
  return {
    sourcePath: `/fotos/${partial.id}.jpg`,
    fileName: `${partial.id}.jpg`,
    ext: '.jpg',
    fileSize: 10,
    width: 100,
    height: 80,
    sharpness: 10,
    sharpnessScore: 50,
    hash: '00',
    status: 'kept',
    edits: NEUTRAL_EDITS,
    autoEdits: NEUTRAL_EDITS,
    importedAt: Date.now(),
    developedFrom: 'raster',
    usedEmbeddedPreview: false,
    rating: 0,
    keywords: [],
    ...partial
  }
}

const today = Date.now()
const photos = [
  photo({ id: 'a', rating: 5, color: 'rot', camera: 'Canon EOS R5', lens: 'RF 70-200', iso: 400, capturedAt: today, keywords: ['rennen'], flag: 'pick' }),
  photo({ id: 'b', rating: 2, color: 'blau', camera: 'Sony A7', iso: 3200, capturedAt: today - 10 * 86400000, flag: 'reject', status: 'blurry' }),
  photo({ id: 'c', rating: 5, capturedAt: today, fileName: 'ziel.jpg', ext: '.cr3' })
]

assert.equal(filterPhotos(photos, { ...EMPTY_FILTER, minStars: 5 }, []).length, 2)
assert.equal(filterPhotos(photos, { ...EMPTY_FILTER, minStars: 5, date: 'today', color: 'rot' }, []).length, 1)
assert.equal(matchesFilter(photos[1], { ...EMPTY_FILTER, flag: 'reject', isoMin: 1000 }, undefined), true)
assert.equal(filterPhotos(photos, { ...EMPTY_FILTER, text: 'ziel' }, []).map((item) => item.id).join(), 'c')
assert.equal(filterPhotos(photos, { ...EMPTY_FILTER, albumId: 'alb' }, [{ id: 'alb', name: 'Rennen', photoIds: ['a', 'c'] }]).length, 2)
assert.equal(filterPhotos(photos, { ...EMPTY_FILTER, keyword: 'rennen', lens: '70-200', fileType: 'jpg' }, []).length, 1)

const many: PhotoRecord[] = []
for (let i = 0; i < 10000; i += 1) {
  many.push(photo({ id: `p${i}`, rating: i % 6, capturedAt: today - (i % 20) * 86400000, camera: i % 2 ? 'Canon' : 'Nikon' }))
}
const started = Date.now()
const hits = filterPhotos(many, { ...EMPTY_FILTER, minStars: 5, camera: 'Canon' }, [])
const elapsed = Date.now() - started
assert.ok(hits.length > 0)
assert.ok(elapsed < 500, `Filter über 10000 Einträge dauerte ${elapsed} ms`)

const dir = mkdtempSync(join(tmpdir(), 'lk-catalog-'))
const db = new CatalogDb(join(dir, 'catalog.sqlite'))
db.save(
  { version: 1, settings: { blurThreshold: 32, duplicateDistance: 8 }, photos: many.slice(0, 50) },
  { albums: [{ id: 'alb', name: 'Rennen', photoIds: ['p1'] }], smartAlbums: [], folders: ['/fotos'], xmpSidecars: false }
)
const loaded = db.load()
assert.equal(loaded?.catalog.photos.length, 50)
assert.equal(loaded?.library.albums[0]?.photoIds[0], 'p1')
assert.equal(loaded?.catalog.photos.find((item) => item.id === 'p5')?.rating, 5)
db.close()
console.log(`Bibliothek: ok, 10000 Filter in ${elapsed} ms`)
