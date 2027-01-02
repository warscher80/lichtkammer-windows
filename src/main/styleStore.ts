import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { StyleSample } from '../shared/style'

export class StyleStore {
  samples: StyleSample[] = []

  constructor(private readonly file: string) {}

  async load(): Promise<void> {
    if (!existsSync(this.file)) return
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8')) as { samples?: StyleSample[] }
      this.samples = Array.isArray(parsed.samples) ? parsed.samples : []
    } catch {
      this.samples = []
    }
  }

  async save(): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true })
    await writeFile(this.file, JSON.stringify({ samples: this.samples }))
  }

  remember(sample: StyleSample): void {
    this.samples = this.samples.filter((item) => item.photoId !== sample.photoId)
    this.samples.push(sample)
  }

  reset(): void {
    this.samples = []
  }
}
