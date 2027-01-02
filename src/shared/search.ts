export interface FaceHit {
  x: number
  y: number
  w: number
  h: number
  cluster: number
}

export interface PhotoIndex {
  photoId: string
  /** CLIP-Bildvektor, 512 Werte. */
  embedding: number[]
  text: string
  bibs: string[]
  faces: FaceHit[]
}

export interface PersonCluster {
  id: number
  name: string
  photoIds: string[]
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0
  let na = 0
  let nb = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i += 1) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  return denom > 0 ? dot / denom : 0
}

export function bibNumbers(text: string): string[] {
  const found = text.match(/\b\d{1,4}\b/g) ?? []
  return [...new Set(found)]
}

export function parseStartList(csv: string): Map<string, string> {
  const names = new Map<string, string>()
  for (const line of csv.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || /^startnummer/i.test(trimmed)) continue
    const [number, ...rest] = trimmed.split(/[;,]/)
    const name = rest.join(' ').trim()
    if (number && name) names.set(number.trim(), name)
  }
  return names
}

export function racerFolder(bib: string, names: Map<string, string>): string {
  const name = names.get(bib)
  const safe = (name ?? 'ohne-Name').replace(/[\\/:*?"<>|]/g, '').trim() || 'ohne-Name'
  return `${bib}_${safe}`
}

/** Gleiche Person, wenn die Gesichtsvektoren nah genug sind. */
export function clusterFaces(vectors: { photoId: string; vector: number[] }[], threshold = 0.78): number[] {
  const parent = vectors.map((_, index) => index)
  const find = (index: number): number => {
    let root = index
    while (parent[root] !== root) root = parent[root]
    return root
  }
  for (let i = 0; i < vectors.length; i += 1) {
    for (let j = i + 1; j < vectors.length; j += 1) {
      if (cosine(vectors[i].vector, vectors[j].vector) >= threshold) parent[find(i)] = find(j)
    }
  }
  const ids = new Map<number, number>()
  return vectors.map((_, index) => {
    const root = find(index)
    if (!ids.has(root)) ids.set(root, ids.size + 1)
    return ids.get(root) as number
  })
}
