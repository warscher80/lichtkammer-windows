import assert from 'node:assert/strict'
import { bibNumbers, clusterFaces, cosine, parseStartList, racerFolder } from '../src/shared/search'
import { loadVocab, tokenize } from '../src/main/engine/wordpiece'
import { EMPTY_FILTER, filterPhotos } from '../src/shared/library'
import { NEUTRAL_EDITS, type PhotoRecord } from '../src/shared/types'
import { detectFaces, embedText, indexPhoto, rankPhotos } from '../src/main/engine/vision'

assert.deepEqual(bibNumbers('Start 23 und 7'), ['23', '7'])
const list = parseStartList('Startnummer;Name\n23;Anna Berg\n7,Jonas')
assert.equal(list.get('23'), 'Anna Berg')
assert.equal(racerFolder('23', list), '23_Anna Berg')

const same = clusterFaces([
  { photoId: 'a', vector: [1, 0, 0] },
  { photoId: 'b', vector: [0.99, 0.01, 0] },
  { photoId: 'c', vector: [0, 1, 0] }
])
assert.equal(same[0], same[1])
assert.notEqual(same[0], same[2])

const vocab = loadVocab('[PAD]\n[UNK]\n[CLS]\n[SEP]\nHund\nBerge\n')
assert.deepEqual(tokenize('Hund Berge', vocab), [2, 4, 5, 3])

const photos: PhotoRecord[] = Array.from({ length: 20000 }, (_, index) => ({
  id: String(index),
  sourcePath: `/f/${index}.jpg`,
  fileName: `${index}.jpg`,
  ext: '.jpg',
  fileSize: 1,
  width: 10,
  height: 10,
  sharpness: 1,
  sharpnessScore: 1,
  hash: '0',
  status: 'kept',
  edits: NEUTRAL_EDITS,
  autoEdits: NEUTRAL_EDITS,
  importedAt: 1,
  developedFrom: 'raster',
  usedEmbeddedPreview: false
}))
const started = Date.now()
const hits = filterPhotos(photos, { ...EMPTY_FILTER, text: 'hund', searchIds: photos.filter((_, index) => index % 50 === 0).map((photo) => photo.id) }, [])
assert.equal(hits.length, 400)
assert.ok(Date.now() - started < 200, 'Suche über 20.000 Fotos muss schnell bleiben')

const query = [1, 0]
const near = cosine([0.9, 0.1], query)
assert.ok(near > 0.9)

async function modelCheck(): Promise<void> {
  const samples = [
    ['erdbeeren', 'beispiele/11-erdbeeren.png'],
    ['leuchtturm', 'beispiele/10-leuchtturm.jpg'],
    ['wasserfall', 'beispiele/05-wasserfall-unscharf.jpg']
  ] as const
  const indexes: Awaited<ReturnType<typeof indexPhoto>>['index'][] = []
  for (const [id, path] of samples) {
    const result = await indexPhoto(id, path)
    indexes.push(result.index)
  }
  const ranked = rankPhotos(indexes, await embedText('Erdbeeren'), new Map(), 'Erdbeeren')
  assert.equal(ranked[0].photoId, 'erdbeeren')
  const tower = rankPhotos(indexes, await embedText('Leuchtturm'), new Map(), 'Leuchtturm')
  assert.equal(tower[0].photoId, 'leuchtturm')
  const strawberryFaces = await detectFaces('beispiele/11-erdbeeren.png')
  assert.equal(strawberryFaces.length, 0)
  console.log('KI-Suche ok', ranked[0].score.toFixed(3), tower[0].score.toFixed(3))
}

void modelCheck()
