import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { PersonCluster, PhotoIndex } from '../shared/search'

export interface SearchState {
  version?: number
  photos: PhotoIndex[]
  names: Record<string, string>
  startList: Record<string, string>
}

const SEARCH_VERSION = 2

export class SearchStore {
  state: SearchState = { photos: [], names: {}, startList: {} }

  constructor(private readonly file: string) {}

  async load(): Promise<void> {
    if (!existsSync(this.file)) return
    try {
      this.state = JSON.parse(await readFile(this.file, 'utf8')) as SearchState
      this.state.photos ??= []
      this.state.names ??= {}
      this.state.startList ??= {}
      if (this.state.version !== SEARCH_VERSION) {
        this.state = { version: SEARCH_VERSION, photos: [], names: this.state.names, startList: this.state.startList }
      }
    } catch {
      this.state = { photos: [], names: {}, startList: {} }
    }
  }

  async save(): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true })
    this.state.version = SEARCH_VERSION
    await writeFile(this.file, JSON.stringify(this.state))
  }

  indexedIds(): Set<string> {
    return new Set(this.state.photos.map((photo) => photo.photoId))
  }

  people(): PersonCluster[] {
    const groups = new Map<number, string[]>()
    for (const photo of this.state.photos) {
      for (const face of photo.faces) {
        if (!face.cluster) continue
        const list = groups.get(face.cluster) ?? []
        if (!list.includes(photo.photoId)) list.push(photo.photoId)
        groups.set(face.cluster, list)
      }
    }
    return [...groups.entries()].map(([id, photoIds]) => ({
      id,
      name: this.state.names[String(id)] ?? '',
      photoIds
    }))
  }
}
