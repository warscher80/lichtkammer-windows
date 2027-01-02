import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { app, dialog, type BrowserWindow, shell } from 'electron'
import sharp from 'sharp'
import { detectMotif, MOTIF_LOOK, type Motif } from '../shared/motif'
import { applyCulling } from './engine/culling'
import { collectImages, copyCulledFiles } from './engine/files'
import { SupersededError, type ImagePool, type RawPreview } from './pool'
import {
  cloneEdits,
  cloneMasks,
  sanitizeEdits,
  DEFAULT_SETTINGS,
  editKey,
  NEUTRAL_EDITS,
  type Catalog,
  type CopyResult,
  type EditParams,
  type ExportOptions,
  type ExportResult,
  type JobProgress,
  type Notice,
  type PhotoRecord,
  type PreviewPayload,
  type Settings,
  type MaskOverlayPayload,
  type MaskRasterPayload
} from '../shared/types'
import { computeAutoMask, ensureMaskModels, maskToPngDataUrl } from './engine/segment'
import { buildMaskRaster, decodePreview } from './engine/process'
import { createMask, type MaskKind } from '../shared/masks'
import { groupBursts, pickBurst, type RacePhoto } from '../shared/race'
import { suggestSnowEdits } from '../shared/snow'
import { scoreThumb } from './engine/raceScore'
import { CatalogDb, type LibraryState } from './catalogDb'
import { EMPTY_FILTER, type ColorLabel, type LibraryFilter } from '../shared/library'
import { writeSidecar } from './engine/xmp'
import { SearchStore } from './searchStore'
import { assignClusters, embedText, indexPhoto, prepareSearch, rankPhotos } from './engine/vision'
import { cosine, parseStartList, type PersonCluster } from '../shared/search'
import { StyleStore } from './styleStore'
import { applyGuess, predictStyle, sampleValues, STYLE_NEEDED, styleProgress, type StyleFeatures } from '../shared/style'
import { watch, type FSWatcher } from 'node:fs'

/** Erhöhen, wenn sich die Analyse ändert: alte Zwischenspeicher-Einträge werden dann ignoriert. */
const ANALYSIS_VERSION = 3

const IDLE: JobProgress = { active: false, phase: 'idle', current: 0, total: 0, label: '' }

export class Session {
  private catalog: Catalog = { version: 1, settings: { ...DEFAULT_SETTINGS }, photos: [] }
  private saveTimer: NodeJS.Timeout | null = null
  private busy = false
  private importing = false
  /** Zahlen des letzten Imports (Rauchtest und Fehlersuche). */
  lastImport = { added: 0, cached: 0, analyzed: 0, seconds: 0 }
  private importPending: string[] = []
  private cancelRequested = false
  private readonly catalogPath: string
  private readonly thumbDir: string
  private readonly analysisDir: string
  private readonly dbPath: string
  private db: CatalogDb | null = null
  private library: LibraryState = { albums: [], smartAlbums: [], folders: [], xmpSidecars: false }
  private watchers: FSWatcher[] = []
  private watchTimer: NodeJS.Timeout | null = null
  private readonly search: SearchStore
  private faceVectors: { photoId: string; face: number; vector: number[] }[] = []
  private readonly style: StyleStore

  constructor(
    readonly pool: ImagePool,
    private readonly emit: (channel: string, payload: unknown) => void,
    private readonly getWindow: () => BrowserWindow | null
  ) {
    const root = app.getPath('userData')
    this.catalogPath = join(root, 'catalog.json')
    this.dbPath = join(root, 'catalog.sqlite')
    this.thumbDir = join(root, 'cache', 'thumbs')
    this.analysisDir = join(root, 'cache', 'analysis')
    this.search = new SearchStore(join(root, 'cache', 'search-index.json'))
    this.style = new StyleStore(join(root, 'style.json'))
  }

  async init(): Promise<void> {
    await mkdir(this.thumbDir, { recursive: true })
    await mkdir(this.analysisDir, { recursive: true })
    await this.search.load()
    await this.style.load()
    this.db = new CatalogDb(this.dbPath)
    const stored = this.db.load()
    if (stored) {
      for (const photo of stored.catalog.photos) {
        photo.edits = sanitizeEdits(photo.edits)
        photo.autoEdits = sanitizeEdits(photo.autoEdits)
      }
      this.catalog = stored.catalog
      this.library = stored.library
      this.ensureSmartAlbum()
      this.startWatchers()
      return
    }
    try {
      const raw = await readFile(this.catalogPath, 'utf8')
      const parsed = JSON.parse(raw) as Catalog
      if (parsed.version === 1 && Array.isArray(parsed.photos) && parsed.settings) {
        // Ältere Kataloge: fehlende Regler (Weiß, Schwarz, HSL, Looks, Zuschnitt) ergänzen.
        for (const photo of parsed.photos) {
          photo.edits = sanitizeEdits(photo.edits)
          photo.autoEdits = sanitizeEdits(photo.autoEdits)
        }
        this.catalog = parsed
      }
    } catch {
      this.catalog = { version: 1, settings: { ...DEFAULT_SETTINGS }, photos: [] }
    }
    this.ensureSmartAlbum()
    await this.persist()
    this.startWatchers()
  }

  getCatalog(): Catalog {
    return {
      ...this.catalog,
      albums: this.library.albums,
      smartAlbums: this.library.smartAlbums,
      xmpSidecars: this.library.xmpSidecars,
      style: {
        learned: this.style.samples.length,
        needed: STYLE_NEEDED,
        ready: this.style.samples.length >= STYLE_NEEDED
      }
    }
  }

  async importDialog(kind: 'files' | 'folder'): Promise<void> {
    const window = this.getWindow()
    if (!window) return
    const result = await dialog.showOpenDialog(window, {
      title: kind === 'folder' ? 'Ordner importieren' : 'Fotos importieren',
      properties: kind === 'folder' ? ['openDirectory', 'multiSelections'] : ['openFile', 'multiSelections'],
      filters:
        kind === 'files'
          ? [
              {
                name: 'Bilder',
                extensions: [
                  'jpg',
                  'jpeg',
                  'png',
                  'webp',
                  'tif',
                  'tiff',
                  'gif',
                  'cr2',
                  'cr3',
                  'nef',
                  'arw',
                  'dng',
                  'raf',
                  'orf',
                  'rw2',
                  'raw'
                ]
              }
            ]
          : undefined
    })
    if (result.canceled || result.filePaths.length === 0) return
    await this.importPaths(result.filePaths)
  }

  async importSamples(): Promise<void> {
    const directory = samplesDirectory()
    if (!directory) {
      this.notice('error', 'Der Ordner „beispiele“ wurde nicht gefunden.')
      return
    }
    await this.importPaths([directory])
  }

  /**
   * Import: Fotos erscheinen, sobald sie analysiert sind (mehrere gleichzeitig auf allen Kernen).
   * Bereits bekannte Dateien (gleicher Pfad, gleiche Größe, gleiche Änderungszeit) kommen aus dem
   * Zwischenspeicher und brauchen keine neue Analyse. Die App bleibt währenddessen bedienbar.
   */
  async importPaths(paths: string[]): Promise<void> {
    const accepted = paths.filter((target) => isImportablePath(target))
    if (accepted.length === 0) return
    if (this.busy) {
      this.notice('info', 'Es läuft bereits ein Export. Bitte danach importieren.')
      return
    }
    this.importPending.push(...accepted)
    if (this.importing) {
      this.notice('info', 'Weitere Fotos wurden zur laufenden Analyse hinzugefügt.')
      return
    }
    this.importing = true
    this.cancelRequested = false
    const stats = { added: 0, skipped: 0, cached: 0, failed: [] as string[], analyzed: 0 }
    const started = Date.now()
    let finishedCount = 0
    let totalCount = 0
    let lastFlush = 0
    let lastSave = Date.now()
    let dirty = false

    const flush = async (force: boolean): Promise<void> => {
      const now = Date.now()
      const interval = 280 + this.catalog.photos.length * 0.7
      if (!force && now - lastFlush < interval) return
      lastFlush = now
      if (dirty) {
        this.catalog.photos = applyCulling(this.catalog.photos, this.catalog.settings)
        dirty = false
        this.emit('catalog:update', this.getCatalog())
      }
      const remaining = totalCount - finishedCount
      const elapsed = (now - started) / 1000
      const eta = stats.analyzed >= 6 && remaining > 0 ? Math.round((elapsed / stats.analyzed) * remaining) : null
      this.progress({
        active: true,
        phase: 'import',
        current: finishedCount,
        total: totalCount,
        label: '',
        etaSeconds: remaining === 0 ? 0 : eta,
        cached: stats.cached
      })
      if (force || now - lastSave > 6000) {
        lastSave = now
        await this.persist()
      }
    }

    try {
      while (this.importPending.length > 0 && !this.cancelRequested) {
        const batch = this.importPending.splice(0)
        for (const target of batch) {
          try {
            if ((await stat(target)).isDirectory() && !this.library.folders.includes(target)) {
              this.library.folders.push(target)
            }
          } catch {
            /* Pfad inzwischen weg */
          }
        }
        this.startWatchers()
        const files = await collectImages(batch)
        const known = new Set(this.catalog.photos.map((photo) => photo.sourcePath))
        const queued = new Set<string>()
        const fresh = files.filter((file) => {
          if (known.has(file) || queued.has(file)) return false
          queued.add(file)
          return true
        })
        stats.skipped += files.length - fresh.length
        totalCount += fresh.length
        let next = 0
        const worker = async (): Promise<void> => {
          while (!this.cancelRequested) {
            const index = next
            next += 1
            if (index >= fresh.length) return
            const filePath = fresh[index]
            try {
              const info = await stat(filePath)
              const hit = await this.readAnalysisCache(filePath, info.size, info.mtimeMs)
              const analyzed = hit ?? (await this.pool.analyze(filePath))
              if (hit) stats.cached += 1
              else {
                stats.analyzed += 1
                void this.writeAnalysisCache(filePath, info.size, info.mtimeMs, analyzed)
              }
              const photo = this.createPhoto(filePath, info.size, analyzed)
              await writeFile(join(this.thumbDir, `${photo.id}.jpg`), analyzed.thumb)
              await writeFile(join(this.thumbDir, `${photo.id}.txt`), editKey(photo.edits))
              this.catalog.photos.push(photo)
              stats.added += 1
              dirty = true
            } catch (error) {
              stats.failed.push(`${basename(filePath)}: ${shortError(error)}`)
            }
            finishedCount += 1
            await flush(false)
          }
        }
        const lanes = Math.max(2, this.pool.size + 1)
        await Promise.all(Array.from({ length: lanes }, () => worker()))
      }
    } finally {
      dirty = true
      this.importing = false
      await flush(true)
      this.progress(IDLE)
    }

    void this.backfillMotifs()
    if (!process.argv.some((arg) => arg.startsWith('--smoke-test=') || arg.startsWith('--perf-test=') || arg.startsWith('--gpu-test=') || arg.startsWith('--update-test='))) {
      void this.indexLibrary()
    }
    const parts = [`${stats.added} neue Fotos`]
    if (stats.cached > 0) parts.push(`${stats.cached} aus dem Zwischenspeicher`)
    if (stats.skipped > 0) parts.push(`${stats.skipped} bereits vorhanden`)
    if (this.cancelRequested) parts.push('abgebrochen')
    const seconds = Math.max(1, Math.round((Date.now() - started) / 1000))
    this.lastImport = { added: stats.added, cached: stats.cached, analyzed: stats.analyzed, seconds: (Date.now() - started) / 1000 }
    this.notice(stats.failed.length ? 'error' : 'info', `${parts.join(', ')} in ${seconds} s. Originale bleiben unberührt.`)
    if (stats.failed.length) {
      this.notice('error', `Nicht lesbar: ${stats.failed.slice(0, 3).join(' · ')}`)
    }
  }

  private analysisKey(filePath: string, size: number, mtimeMs: number): string {
    return createHash('sha1').update(`${ANALYSIS_VERSION}|${filePath}|${size}|${Math.round(mtimeMs)}`).digest('hex')
  }

  private async readAnalysisCache(filePath: string, size: number, mtimeMs: number): Promise<Awaited<ReturnType<ImagePool['analyze']>> | null> {
    const key = this.analysisKey(filePath, size, mtimeMs)
    try {
      const [json, thumb] = await Promise.all([
        readFile(join(this.analysisDir, `${key}.json`), 'utf8'),
        readFile(join(this.analysisDir, `${key}.jpg`))
      ])
      const data = JSON.parse(json) as Awaited<ReturnType<ImagePool['analyze']>>
      if (typeof data.sharpness !== 'number' || typeof data.hash !== 'string') return null
      return { ...data, thumb }
    } catch {
      return null
    }
  }

  private async writeAnalysisCache(
    filePath: string,
    size: number,
    mtimeMs: number,
    analyzed: Awaited<ReturnType<ImagePool['analyze']>>
  ): Promise<void> {
    try {
      const key = this.analysisKey(filePath, size, mtimeMs)
      const { thumb, ...rest } = analyzed
      await writeFile(join(this.analysisDir, `${key}.jpg`), thumb)
      await writeFile(join(this.analysisDir, `${key}.json`), JSON.stringify(rest))
    } catch {
      /* Zwischenspeicher ist optional. */
    }
  }

  async setSettings(settings: Settings): Promise<Catalog> {
    this.catalog.settings = {
      blurThreshold: clamp(Math.round(settings.blurThreshold), 0, 90),
      duplicateDistance: clamp(Math.round(settings.duplicateDistance), 0, 24)
    }
    this.catalog.photos = applyCulling(this.catalog.photos, this.catalog.settings)
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  async setEdits(id: string, edits: EditParams): Promise<void> {
    const photo = this.catalog.photos.find((item) => item.id === id)
    if (!photo) return
    photo.edits = sanitizeEdits(edits)
    this.queueSave()
    void this.learnFromEdit(photo)
  }

  private async featuresFor(photo: PhotoRecord): Promise<StyleFeatures> {
    const indexed = this.search.state.photos.find((item) => item.photoId === photo.id)
    let brightness = 0.5
    let warmth = 0
    const thumb = join(this.thumbDir, `${photo.id}.jpg`)
    if (existsSync(thumb)) {
      const raw = await sharp(thumb).resize(32, 32, { fit: 'fill' }).removeAlpha().raw().toBuffer()
      let luma = 0
      let warm = 0
      const pixels = raw.length / 3
      for (let i = 0; i < raw.length; i += 3) {
        luma += (raw[i] * 0.2126 + raw[i + 1] * 0.7152 + raw[i + 2] * 0.0722) / 255
        warm += raw[i] - raw[i + 2]
      }
      brightness = luma / pixels
      warmth = warm / pixels
    }
    return {
      scene: photo.motif ?? 'other',
      brightness,
      warmth,
      iso: photo.iso ?? 0,
      person: (indexed?.faces.length ?? 0) > 0 || photo.motif === 'portrait',
      embedding: indexed?.embedding ?? []
    }
  }

  private async learnFromEdit(photo: PhotoRecord): Promise<void> {
    const changed = sampleValues(photo.edits)
    const baseline = sampleValues(photo.autoEdits)
    const differs = Object.keys(changed).some((key) => Math.abs(changed[key as keyof typeof changed] - baseline[key as keyof typeof baseline]) > 0.01) || photo.edits.preset !== photo.autoEdits.preset
    if (!differs) return
    const features = await this.featuresFor(photo)
    this.style.remember({ photoId: photo.id, ...features, values: changed, preset: photo.edits.preset })
    await this.style.save()
    this.emit('catalog:update', this.getCatalog())
  }

  async applyMyStyle(ids?: string[]): Promise<Catalog> {
    if (this.style.samples.length < STYLE_NEEDED) {
      this.notice('info', styleProgress(this.style.samples.length))
      return this.getCatalog()
    }
    const wanted = ids ? new Set(ids) : null
    const targets = this.catalog.photos.filter((photo) => (wanted ? wanted.has(photo.id) : photo.status === 'kept'))
    for (const photo of targets) {
      const guess = predictStyle(this.style.samples, await this.featuresFor(photo))
      if (!guess) continue
      photo.edits = sanitizeEdits({
        ...applyGuess(photo.edits, guess),
        rotate: photo.edits.rotate,
        straighten: photo.edits.straighten,
        crop: photo.edits.crop,
        masks: photo.edits.masks
      })
    }
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    this.notice('info', `${targets.length} ${targets.length === 1 ? 'Foto' : 'Fotos'} in deinem Stil.`)
    return this.getCatalog()
  }

  async styleWhy(id: string): Promise<string> {
    const photo = this.catalog.photos.find((item) => item.id === id)
    if (!photo) return 'Kein Foto gewählt.'
    if (this.style.samples.length < STYLE_NEEDED) return `${styleProgress(this.style.samples.length)}. Bearbeite noch ein paar Fotos, dann kennt Lichtkammer deinen Stil.`
    const guess = predictStyle(this.style.samples, await this.featuresFor(photo))
    return guess?.why ?? 'Noch kein Stil.'
  }

  async resetStyle(): Promise<Catalog> {
    this.style.reset()
    await this.style.save()
    this.emit('catalog:update', this.getCatalog())
    this.notice('info', 'Dein Stil ist zurückgesetzt.')
    return this.getCatalog()
  }

  async applyAuto(id: string): Promise<Catalog> {
    const photo = this.catalog.photos.find((item) => item.id === id)
    if (!photo) return this.catalog
    // Automatik für Licht und Farbe; Look, Drehung, Zuschnitt und Masken bleiben.
    const auto = sanitizeEdits(photo.autoEdits)
    photo.edits = {
      ...auto,
      preset: photo.edits.preset,
      presetStrength: photo.edits.presetStrength,
      rotate: photo.edits.rotate,
      straighten: photo.edits.straighten,
      crop: photo.edits.crop,
      masks: photo.edits.masks,
      denoise: photo.edits.denoise,
      sharpenRadius: photo.edits.sharpenRadius,
      sharpenDetail: photo.edits.sharpenDetail,
      sharpenMask: photo.edits.sharpenMask,
      lensCorrection: photo.edits.lensCorrection,
      lensDistortion: photo.edits.lensDistortion,
      lensVignette: photo.edits.lensVignette,
      lensCa: photo.edits.lensCa
    }
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  /** Motiv aus der kleinen Listenvorschau bestimmen (für ältere Kataloge ohne Motiv). */
  private async motifFor(photo: PhotoRecord): Promise<Motif> {
    if (photo.motif) return photo.motif
    try {
      const small = await sharp(join(this.thumbDir, `${photo.id}.jpg`))
        .resize({ width: 240, height: 240, fit: 'inside' })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
      photo.motif = detectMotif(small.data, small.info.width, small.info.height)
    } catch {
      photo.motif = 'other'
    }
    return photo.motif
  }

  /** Motive aller Fotos nachtragen (Hintergrund, schnell), damit die Look-Vorschläge sofort da sind. */
  async backfillMotifs(): Promise<void> {
    let changed = false
    for (const photo of this.catalog.photos) {
      if (photo.motif) continue
      await this.motifFor(photo)
      changed = true
    }
    if (changed) {
      this.queueSave()
      this.emit('catalog:update', this.getCatalog())
    }
  }

  /**
   * „Automatisch perfekt“: Licht und Farbe automatisch, dazu der zum Motiv passende Look (Porträt, Landschaft, Nacht …).
   * Drehung und Zuschnitt bleiben. Ohne Kennungen: alle behaltenen Fotos.
   */
  async autoPerfect(ids?: string[]): Promise<Catalog> {
    const wanted = ids ? new Set(ids) : null
    const targets = this.catalog.photos.filter((photo) => (wanted ? wanted.has(photo.id) : photo.status === 'kept'))
    for (const photo of targets) {
      const motif = await this.motifFor(photo)
      const auto = sanitizeEdits(photo.autoEdits)
      await this.applySnowIfNeeded(photo, auto)
      const learned = this.style.samples.length >= STYLE_NEEDED ? predictStyle(this.style.samples, await this.featuresFor(photo)) : null
      photo.edits = {
        ...auto,
        ...(learned ? learned.values : {}),
        preset: learned?.preset ?? MOTIF_LOOK[motif],
        presetStrength: 70,
        rotate: photo.edits.rotate,
        straighten: photo.edits.straighten,
        crop: photo.edits.crop,
        masks: photo.edits.masks,
        denoise: photo.edits.denoise,
        sharpenRadius: photo.edits.sharpenRadius,
        sharpenDetail: photo.edits.sharpenDetail,
        sharpenMask: photo.edits.sharpenMask,
        lensCorrection: photo.edits.lensCorrection,
        lensDistortion: photo.edits.lensDistortion,
        lensVignette: photo.edits.lensVignette,
        lensCa: photo.edits.lensCa
      }
    }
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    this.notice('info', `${targets.length} ${targets.length === 1 ? 'Foto' : 'Fotos'} automatisch verbessert – jeweils mit dem passenden Look. Feinschliff: Foto doppelklicken.`)
    return this.getCatalog()
  }

  /** Eine Bearbeitung (ohne Drehung und Zuschnitt) auf andere Fotos übertragen. */
  async applyEditsTo(source: EditParams, ids: string[]): Promise<Catalog> {
    const wanted = new Set(ids)
    const clean = sanitizeEdits(source)
    for (const photo of this.catalog.photos) {
      if (!wanted.has(photo.id)) continue
      photo.edits = {
        ...clean,
        rotate: photo.edits.rotate,
        straighten: photo.edits.straighten,
        crop: photo.edits.crop,
        masks: cloneMasks(clean.masks)
      }
    }
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  async resetEdits(id: string): Promise<Catalog> {
    const photo = this.catalog.photos.find((item) => item.id === id)
    if (!photo) return this.catalog
    photo.edits = cloneEdits(NEUTRAL_EDITS)
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  async restore(ids: string[]): Promise<Catalog> {
    const wanted = new Set(ids)
    for (const photo of this.catalog.photos) {
      if (wanted.has(photo.id)) photo.pin = 'kept'
    }
    this.catalog.photos = applyCulling(this.catalog.photos, this.catalog.settings)
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  /** Skirennen: Serien bilden, beste Aufnahme behalten, unscharfe aussortieren. Dateien bleiben. */
  async selectBest(): Promise<Catalog> {
    const photos = this.catalog.photos
    this.progress({ active: true, phase: 'race', current: 0, total: photos.length, label: 'Beste auswählen' })
    const scored: RacePhoto[] = []
    for (let index = 0; index < photos.length; index += 1) {
      const photo = photos[index]
      if (photo.raceScore == null) {
        try {
          const metrics = await scoreThumb(join(this.thumbDir, `${photo.id}.jpg`), photo.id)
          photo.raceScore = metrics.score
        } catch {
          photo.raceScore = photo.sharpnessScore
        }
      }
      scored.push({
        id: photo.id,
        capturedAt: photo.capturedAt,
        hash: photo.hash,
        sharpness: photo.sharpness,
        score: photo.raceScore ?? photo.sharpnessScore
      })
      this.progress({
        active: true,
        phase: 'race',
        current: index + 1,
        total: photos.length,
        label: photo.fileName
      })
    }
    const byId = new Map(photos.map((photo) => [photo.id, photo]))
    for (const burst of groupBursts(scored)) {
      const members = burst.map((id) => scored.find((item) => item.id === id)!).filter(Boolean)
      const pick = pickBurst(members)
      for (const id of burst) {
        const photo = byId.get(id)
        if (!photo) continue
        photo.burstId = burst.length > 1 ? burst[0] : undefined
        photo.favorite = id === pick.favoriteId
        photo.pin = id === pick.favoriteId ? 'kept' : pick.rejectIds.includes(id) ? 'blurry' : 'kept'
      }
    }
    this.catalog.photos = applyCulling(this.catalog.photos, this.catalog.settings)
    await this.persist()
    this.progress(IDLE)
    this.emit('catalog:update', this.getCatalog())
    this.notice('info', 'Beste Aufnahmen ausgewählt. Aussortierte Fotos liegen unter „Aussortiert“, die Dateien bleiben.')
    return this.getCatalog()
  }

  async setFavorite(id: string): Promise<Catalog> {
    const photo = this.catalog.photos.find((item) => item.id === id)
    if (!photo) return this.catalog
    const burst = photo.burstId
    for (const item of this.catalog.photos) {
      if (burst && item.burstId === burst) {
        item.favorite = item.id === id
        item.pin = item.id === id ? 'kept' : item.pin === 'blurry' ? 'blurry' : 'kept'
      }
    }
    photo.favorite = true
    photo.pin = 'kept'
    this.catalog.photos = applyCulling(this.catalog.photos, this.catalog.settings)
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  async trashRejected(): Promise<Catalog> {
    const rejected = this.catalog.photos.filter((photo) => photo.status === 'blurry' || photo.status === 'duplicate')
    for (const photo of rejected) {
      try {
        await shell.trashItem(photo.sourcePath)
      } catch {
        /* Datei bleibt, wenn der Papierkorb sie nicht nimmt */
      }
    }
    const gone = new Set(rejected.map((photo) => photo.id))
    this.catalog.photos = this.catalog.photos.filter((photo) => !gone.has(photo.id))
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    this.notice('info', `${rejected.length} Fotos in den Papierkorb verschoben.`)
    return this.getCatalog()
  }

  async snowWhite(id: string, wholeBurst: boolean): Promise<Catalog> {
    const photo = this.requirePhoto(id)
    const targets = wholeBurst && photo.burstId
      ? this.catalog.photos.filter((item) => item.burstId === photo.burstId)
      : [photo]
    for (const item of targets) {
      const edits = cloneEdits(item.edits)
      await this.applySnowIfNeeded(item, edits, true)
      item.edits = edits
    }
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  private async applySnowIfNeeded(photo: PhotoRecord, edits: EditParams, force = false): Promise<void> {
    try {
      const thumb = await sharp(join(this.thumbDir, `${photo.id}.jpg`)).removeAlpha().raw().toBuffer({ resolveWithObject: true })
      const snow = suggestSnowEdits(thumb.data, thumb.info.width, thumb.info.height)
      if (!force && snow.snowShare < 0.18) return
      if (snow.snowShare < 0.08) return
      edits.temperature = Math.max(-100, Math.min(100, edits.temperature + snow.temperature))
      edits.tint = Math.max(-100, Math.min(100, edits.tint + snow.tint))
      edits.exposure = Math.max(-3, Math.min(3, Math.round((edits.exposure + snow.exposure) * 20) / 20))
    } catch {
      /* ohne Vorschau keine Schneekorrektur */
    }
  }

  async markBlurry(ids: string[]): Promise<Catalog> {
    const wanted = new Set(ids)
    for (const photo of this.catalog.photos) {
      if (wanted.has(photo.id)) photo.pin = 'blurry'
    }
    this.catalog.photos = applyCulling(this.catalog.photos, this.catalog.settings)
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  async removeFromLibrary(ids: string[]): Promise<Catalog> {
    const wanted = new Set(ids)
    this.catalog.photos = applyCulling(
      this.catalog.photos.filter((photo) => !wanted.has(photo.id)),
      this.catalog.settings
    )
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    this.notice('info', 'Aus der Bibliothek genommen. Die Dateien auf der Festplatte bleiben erhalten.')
    return this.getCatalog()
  }

  async preview(
    id: string,
    edits: EditParams | null,
    maxEdge: number,
    options: { ignoreCrop?: boolean; purpose?: string } = {}
  ): Promise<PreviewPayload | null> {
    const photo = this.requirePhoto(id)
    const purpose = options.purpose ?? 'main'
    try {
      const rendered = await this.pool.render(
        {
          filePath: photo.sourcePath,
          edits: edits ? sanitizeEdits(edits) : cloneEdits(NEUTRAL_EDITS),
          maxEdge: clamp(Math.round(maxEdge), 200, 4096),
          format: 'jpeg',
          quality: 84,
          ignoreCrop: options.ignoreCrop === true,
          photoId: photo.id,
          overlay: options.purpose === 'main'
        },
        { affinity: photo.sourcePath, supersede: `preview:${purpose}` }
      )
      return {
        dataUrl: `data:image/jpeg;base64,${Buffer.from(rendered.buffer).toString('base64')}`,
        width: rendered.width,
        height: rendered.height,
        histogram: rendered.histogram
      }
    } catch (error) {
      if (error instanceof SupersededError) return null
      throw error
    }
  }

  /**
   * Foto in Bildschirmgröße, roh dekodiert und ohne Bearbeitung: Die Oberfläche rechnet die Bearbeitung auf der Grafikkarte.
   * `purpose`: main (Bedienung, zuerst), tiny (kleine Platzhalter-Vorschau), prefetch (Nachbarfotos vorladen).
   */
  async rawPreview(id: string, edge: number, purpose: string): Promise<RawPreview | null> {
    const photo = this.catalog.photos.find((item) => item.id === id)
    if (!photo) return null
    const maxEdge = clamp(Math.round(edge), 200, 4096)
    try {
      if (purpose === 'prefetch') {
        return await this.pool.decode(photo.sourcePath, maxEdge, { affinity: photo.sourcePath, priority: 1 }, photo.edits)
      }
      if (purpose === 'tiny') {
        return await this.pool.decode(photo.sourcePath, maxEdge, { supersede: 'raw:tiny', priority: 2 }, photo.edits)
      }
      return await this.pool.decode(
        photo.sourcePath,
        maxEdge,
        {
          affinity: photo.sourcePath,
          supersede: `raw:${purpose}:${maxEdge >= 3000 ? 'big' : 'fit'}`,
          priority: 2
        },
        photo.edits
      )
    } catch (error) {
      if (error instanceof SupersededError) return null
      throw error
    }
  }

  async lookPreviews(id: string, edits: EditParams): Promise<string[] | null> {
    const photo = this.requirePhoto(id)
    try {
      const buffers = await this.pool.looks(
        { filePath: photo.sourcePath, edits: sanitizeEdits(edits), edge: 220, photoId: photo.id },
        { affinity: photo.sourcePath, supersede: 'looks' }
      )
      return buffers.map((buffer) => `data:image/jpeg;base64,${buffer.toString('base64')}`)
    } catch (error) {
      if (error instanceof SupersededError) return null
      throw error
    }
  }

  /** „Alle sichern“: alle behaltenen Fotos mit Bearbeitung als JPEG in einen Ordner. */
  async saveAll(): Promise<ExportResult | null> {
    const directory = await this.chooseOutputDir()
    if (!directory) return null
    const result = await this.exportPhotos({ directory, format: 'jpeg', quality: 92, scope: 'kept' })
    this.notice('info', `${result.exported} Fotos gesichert in ${directory}`)
    if (result.files[0]) shell.showItemInFolder(result.files[0])
    return result
  }

  /** Vorschaubild als JPEG-Bytes (für das lkthumb-Protokoll). Rendert nur, wenn die Bearbeitung neuer ist. */
  async thumbBytes(id: string): Promise<Buffer | null> {
    const photo = this.catalog.photos.find((item) => item.id === id)
    if (!photo) return null
    const file = join(this.thumbDir, `${photo.id}.jpg`)
    const keyFile = join(this.thumbDir, `${photo.id}.txt`)
    const edits = photo.edits
    const key = editKey(edits)
    let current = ''
    try {
      current = await readFile(keyFile, 'utf8')
    } catch {
      current = ''
    }
    if (current === key) {
      try {
        return await readFile(file)
      } catch {
        /* neu rendern */
      }
    }
    try {
      const rendered = await this.pool.render(
        { filePath: photo.sourcePath, edits, maxEdge: 480, format: 'jpeg', quality: 78, photoId: photo.id },
        { affinity: photo.sourcePath, supersede: `thumb:${photo.id}` }
      )
      void writeFile(file, rendered.buffer)
        .then(() => writeFile(keyFile, key))
        .catch(() => undefined)
      return Buffer.from(rendered.buffer)
    } catch (error) {
      if (error instanceof SupersededError) return null
      throw error
    }
  }

  async chooseOutputDir(): Promise<string | null> {
    const window = this.getWindow()
    if (!window) return null
    const prefsFile = join(app.getPath('userData'), 'last-output.txt')
    let defaultPath: string | undefined
    try {
      defaultPath = (await readFile(prefsFile, 'utf8')).trim() || undefined
    } catch {
      defaultPath = undefined
    }
    if (!defaultPath) defaultPath = app.getPath('pictures')
    const result = await dialog.showOpenDialog(window, {
      title: 'Wohin sollen die fertigen Fotos? (Zielordner wählen)',
      defaultPath,
      buttonLabel: 'Hier sichern',
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    void writeFile(prefsFile, result.filePaths[0]).catch(() => undefined)
    return result.filePaths[0]
  }

  async exportPhotos(options: ExportOptions): Promise<ExportResult> {
    if (this.busy) throw new Error('Es läuft bereits ein Vorgang.')
    const selected = this.catalog.photos.filter((photo) => {
      if (options.scope === 'selected') {
        if (options.selectedIds?.length) return options.selectedIds.includes(photo.id)
        return photo.id === options.selectedId
      }
      return photo.status === 'kept'
    })
    if (typeof options.directory !== 'string' || options.directory.includes('\0') || !isAbsolute(options.directory)) {
      throw new Error('Der Zielordner ist ungültig.')
    }
    if (selected.length === 0) throw new Error('Keine Fotos für den Export ausgewählt.')
    this.busy = true
    this.cancelRequested = false
    const files: string[] = []
    const failed: string[] = []
    try {
      await mkdir(options.directory, { recursive: true })
      // Mehrere Fotos gleichzeitig (jedes in einem eigenen Arbeitsprozess): deutlich schneller als eins nach dem anderen.
      const extension = options.format === 'png' ? '.png' : '.jpg'
      const lanes = Math.max(1, Math.min(3, this.pool.size, selected.length))
      let next = 0
      let done = 0
      const reserved = new Set<string>()
      const lane = async (): Promise<void> => {
        while (!this.cancelRequested) {
          const index = next
          next += 1
          if (index >= selected.length) return
          const photo = selected[index]
          this.progress({ active: true, phase: 'export', current: Math.min(selected.length, done + 1), total: selected.length, label: photo.fileName })
          const base = photo.fileName.replace(/\.[^.]+$/, '')
          try {
            const target = await uniqueFile(options.directory, `${base}_lichtkammer${extension}`, reserved)
            const rendered = await this.pool.render({
              filePath: photo.sourcePath,
              edits: photo.edits,
              maxEdge: 0,
              format: options.format,
              quality: options.quality,
              photoId: photo.id
            })
            await writeFile(target, rendered.buffer)
            files.push(target)
            photo.savedKey = editKey(photo.edits)
          } catch (error) {
            failed.push(`${photo.fileName}: ${shortError(error)}`)
          }
          done += 1
        }
      }
      await Promise.all(Array.from({ length: lanes }, () => lane()))
    } finally {
      this.progress(IDLE)
      this.busy = false
      await this.persist()
      this.emit('catalog:update', this.getCatalog())
    }
    if (failed.length) this.notice('error', `Nicht exportiert: ${failed.slice(0, 3).join(' · ')}`)
    return { exported: files.length, directory: options.directory, files }
  }

  async copyCulled(): Promise<CopyResult> {
    const directory = await this.chooseOutputDir()
    if (!directory) return { copied: 0, blurryDir: '', duplicateDir: '' }
    if (this.busy) throw new Error('Es läuft bereits ein Vorgang.')
    this.busy = true
    this.progress({
      active: true,
      phase: 'copy',
      current: 0,
      total: 1,
      label: 'Kopiere aussortierte Fotos'
    })
    try {
      const result = await copyCulledFiles(this.catalog.photos, directory)
      this.notice(
        'info',
        result.copied === 0
          ? 'Nichts zu kopieren. Originale bleiben unberührt.'
          : `${result.copied} Kopien unter „Aussortiert“ abgelegt. Originale bleiben am Ursprungsort.`
      )
      return result
    } finally {
      this.progress(IDLE)
      this.busy = false
    }
  }

  async showPath(target: string): Promise<void> {
    if (!this.ownsPath(target)) return
    shell.showItemInFolder(target)
  }

  ownsPath(target: string): boolean {
    if (!isImportablePath(target)) return false
    const resolved = resolve(target)
    return this.getCatalog().photos.some((photo) => {
      const source = resolve(photo.sourcePath)
      return resolved === source || resolved === dirname(source)
    })
  }

  async prepareMaskModels(): Promise<void> {
    this.progress({ active: true, phase: 'mask', current: 0, total: 1, label: 'Masken-Modelle werden vorbereitet' })
    try {
      await ensureMaskModels((current, total, label) => {
        this.progress({ active: true, phase: 'mask', current, total, label })
      })
    } finally {
      this.progress(IDLE)
    }
  }

  async createAutoMask(id: string, kind: MaskKind): Promise<Catalog> {
    const photo = this.requirePhoto(id)
    if (kind !== 'brush') {
      this.progress({
        active: true,
        phase: 'mask',
        current: 0,
        total: 1,
        label: kind === 'sky' ? 'Himmel wird erkannt' : 'Motiv wird erkannt'
      })
      try {
        if (kind !== 'sky') await this.prepareMaskModels()
        const preview = await decodePreview(photo.sourcePath, 1200)
        await computeAutoMask({
          photoId: photo.id,
          kind,
          rgb: preview.data,
          width: preview.width,
          height: preview.height,
          onProgress: (current, total, label) => {
            this.progress({ active: true, phase: 'mask', current, total, label })
          }
        })
      } finally {
        this.progress(IDLE)
      }
    }
    const mask = createMask(kind, photo.edits.masks ?? [], randomUUID())
    photo.edits = { ...sanitizeEdits(photo.edits), masks: [...(photo.edits.masks ?? []), mask] }
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  async maskOverlay(id: string, maskId: string, maxEdge: number): Promise<MaskOverlayPayload | null> {
    const raster = await this.maskRaster(id, maskId, maxEdge, false)
    if (!raster) return null
    return {
      maskId,
      width: raster.width,
      height: raster.height,
      dataUrl: await maskToPngDataUrl({ data: raster.data, width: raster.width, height: raster.height })
    }
  }

  async maskRaster(id: string, maskId: string, maxEdge: number, ignoreCrop: boolean): Promise<MaskRasterPayload | null> {
    const photo = this.requirePhoto(id)
    const mask = (photo.edits.masks ?? []).find((item) => item.id === maskId)
    if (!mask) return null
    const built = await buildMaskRaster({
      filePath: photo.sourcePath,
      photoId: photo.id,
      mask,
      edits: photo.edits,
      maxEdge: clamp(Math.round(maxEdge), 320, 4096),
      ignoreCrop
    })
    if (!built) return null
    return { maskId, width: built.width, height: built.height, data: built.data }
  }

  people(): PersonCluster[] {
    return this.search.people()
  }

  async searchPhotos(query: string): Promise<string[] | null> {
    const text = query.trim()
    if (!text || this.search.state.photos.length === 0) return null
    const names = new Map<number, string>()
    for (const [id, name] of Object.entries(this.search.state.names)) names.set(Number(id), name)
    for (const photo of this.search.state.photos) {
      for (const bib of photo.bibs) {
        const racer = this.search.state.startList[bib]
        if (racer) names.set(-1, racer)
      }
    }
    const personQuery = /^person (\d+)$/i.exec(text)
    if (personQuery) {
      const person = this.search.people().find((item) => item.id === Number(personQuery[1]))
      return person?.photoIds ?? []
    }
    const needle = text.toLowerCase()
    const racerHits = this.search.state.photos.filter((photo) =>
      photo.bibs.some((bib) => bib === text || (this.search.state.startList[bib] ?? '').toLowerCase().includes(needle))
    )
    if (racerHits.length > 0 && (/^\d{1,4}$/.test(text) || Object.values(this.search.state.startList).some((name) => name.toLowerCase().includes(needle)))) {
      return racerHits.map((photo) => photo.photoId)
    }
    const vector = await embedText(text)
    const neutral = await embedText('ein Foto')
    const ranked = rankPhotos(this.search.state.photos, vector, names, text).map((item) => {
      const photo = this.search.state.photos.find((entry) => entry.photoId === item.photoId)
      const adjusted = photo ? item.score - cosine(photo.embedding, neutral) : item.score
      return { photoId: item.photoId, score: item.score >= 1 ? item.score : adjusted }
    }).sort((a, b) => b.score - a.score)
    const boosted = ranked.filter((item) => item.score >= 1)
    if (boosted.length > 0) return boosted.map((item) => item.photoId)
    const best = ranked[0]?.score ?? 0
    return ranked.filter((item) => item.score >= best - 0.012).map((item) => item.photoId)
  }

  async namePerson(cluster: number, name: string): Promise<Catalog> {
    const trimmed = name.trim().slice(0, 60)
    if (trimmed) this.search.state.names[String(cluster)] = trimmed
    else delete this.search.state.names[String(cluster)]
    const person = this.search.people().find((item) => item.id === cluster)
    if (person && trimmed) {
      const existing = this.library.albums.find((album) => album.name === trimmed)
      if (existing) existing.photoIds = [...new Set([...existing.photoIds, ...person.photoIds])]
      else this.library.albums.push({ id: randomUUID(), name: trimmed, photoIds: person.photoIds })
    }
    await this.search.save()
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  async importStartList(): Promise<Catalog> {
    const window = this.getWindow()
    if (!window) return this.getCatalog()
    const result = await dialog.showOpenDialog(window, {
      title: 'Startliste laden',
      properties: ['openFile'],
      filters: [{ name: 'CSV', extensions: ['csv', 'txt'] }]
    })
    const file = result.filePaths[0]
    if (!file) return this.getCatalog()
    const names = parseStartList(await readFile(file, 'utf8'))
    this.search.state.startList = Object.fromEntries(names)
    for (const photo of this.search.state.photos) {
      for (const bib of photo.bibs) {
        const racer = names.get(bib)
        if (!racer) continue
        const record = this.catalog.photos.find((item) => item.id === photo.photoId)
        if (record) record.keywords = [...new Set([...(record.keywords ?? []), bib, racer])]
      }
    }
    await this.search.save()
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  async indexLibrary(): Promise<void> {
    if (this.busy || this.importing) return
    const pending = this.catalog.photos.filter((photo) => !this.search.indexedIds().has(photo.id))
    if (pending.length === 0) return
    this.busy = true
    this.cancelRequested = false
    try {
      this.progress({ active: true, phase: 'search', current: 0, total: pending.length, label: 'Fotos werden verstanden' })
      await prepareSearch((label) => this.progress({ active: true, phase: 'search', current: 0, total: pending.length, label }))
      for (let i = 0; i < pending.length; i += 1) {
        if (this.cancelRequested) break
        const photo = pending[i]
        const thumb = join(this.thumbDir, `${photo.id}.jpg`)
        const source = existsSync(thumb) ? thumb : photo.sourcePath
        try {
          const result = await indexPhoto(photo.id, source)
          this.search.state.photos = this.search.state.photos.filter((item) => item.photoId !== photo.id)
          this.search.state.photos.push(result.index)
          result.faceVectors.forEach((vector, face) => this.faceVectors.push({ photoId: photo.id, face, vector }))
        } catch {
          /* einzelnes Foto überspringen */
        }
        this.progress({
          active: true,
          phase: 'search',
          current: i + 1,
          total: pending.length,
          label: `Foto ${i + 1} von ${pending.length} verstanden`
        })
      }
      if (this.faceVectors.length > 0) {
        const offset = this.search.state.photos.reduce((max, photo) => Math.max(max, ...photo.faces.map((face) => face.cluster), 0), 0)
        assignClusters(this.search.state.photos, this.faceVectors, offset)
        this.faceVectors = []
      }
      await this.search.save()
    } catch (error) {
      this.notice('error', error instanceof Error ? error.message : 'Die Fotosuche konnte nicht vorbereitet werden.')
    } finally {
      this.busy = false
      this.progress(IDLE)
    }
  }

  cancel(): void {
    this.cancelRequested = true
  }

  private createPhoto(
    filePath: string,
    fileSize: number,
    analyzed: Awaited<ReturnType<ImagePool['analyze']>>
  ): PhotoRecord {
    return {
      id: randomUUID(),
      sourcePath: filePath,
      fileName: basename(filePath),
      ext: extname(filePath).toLowerCase(),
      fileSize,
      width: analyzed.width,
      height: analyzed.height,
      sharpness: analyzed.sharpness,
      sharpnessScore: analyzed.sharpnessScore,
      hash: analyzed.hash,
      pHash: analyzed.pHash,
      contentHash: analyzed.contentHash,
      capturedAt: analyzed.capturedAt,
      status: 'kept',
      edits: cloneEdits(analyzed.autoEdits),
      autoEdits: cloneEdits(analyzed.autoEdits),
      importedAt: Date.now(),
      developedFrom: analyzed.developedFrom,
      usedEmbeddedPreview: analyzed.usedEmbeddedPreview,
      camera: analyzed.camera,
      lens: analyzed.lens,
      iso: analyzed.iso ?? null,
      motif: analyzed.motif,
      rating: 0,
      keywords: []
    }
  }

  private requirePhoto(id: string): PhotoRecord {
    const photo = this.catalog.photos.find((item) => item.id === id)
    if (!photo) throw new Error('Foto nicht mehr in der Bibliothek')
    return photo
  }

  private progress(progress: JobProgress): void {
    this.emit('job:progress', progress)
  }

  private notice(kind: Notice['kind'], message: string): void {
    this.emit('notice', { kind, message } satisfies Notice)
  }

  private queueSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      void this.persist()
    }, 250)
  }

  private async persist(): Promise<void> {
    if (this.db) this.db.save(this.catalog, this.library)
    const temporary = `${this.catalogPath}.tmp`
    await writeFile(temporary, JSON.stringify(this.getCatalog()))
    await rename(temporary, this.catalogPath)
  }

  async setRating(ids: string[], rating: number): Promise<Catalog> {
    const value = Math.max(0, Math.min(5, Math.round(rating)))
    for (const photo of this.photosById(ids)) photo.rating = value
    await this.afterLibraryChange(ids)
    return this.getCatalog()
  }

  async setColor(ids: string[], color: ColorLabel | null): Promise<Catalog> {
    for (const photo of this.photosById(ids)) photo.color = color
    await this.afterLibraryChange(ids)
    return this.getCatalog()
  }

  async setFlag(ids: string[], flag: 'pick' | 'reject' | null): Promise<Catalog> {
    for (const photo of this.photosById(ids)) {
      photo.flag = flag
      photo.pin = flag === 'pick' ? 'kept' : flag === 'reject' ? 'blurry' : null
    }
    this.catalog.photos = applyCulling(this.catalog.photos, this.catalog.settings)
    await this.afterLibraryChange(ids)
    return this.getCatalog()
  }

  async setKeywords(ids: string[], keywords: string[]): Promise<Catalog> {
    const clean = keywords.map((word) => word.trim()).filter((word) => word.length > 0 && word.length < 40).slice(0, 20)
    for (const photo of this.photosById(ids)) photo.keywords = clean
    await this.afterLibraryChange(ids)
    return this.getCatalog()
  }

  async createAlbum(name: string): Promise<Catalog> {
    const trimmed = name.trim().slice(0, 60)
    if (trimmed) this.library.albums.push({ id: randomUUID(), name: trimmed, photoIds: [] })
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  async addToAlbum(albumId: string, ids: string[]): Promise<Catalog> {
    const album = this.library.albums.find((item) => item.id === albumId)
    if (album) {
      for (const id of ids) if (!album.photoIds.includes(id)) album.photoIds.push(id)
    }
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  async saveSmartAlbum(name: string, filter: LibraryFilter): Promise<Catalog> {
    const trimmed = name.trim().slice(0, 60)
    if (trimmed) this.library.smartAlbums.push({ id: randomUUID(), name: trimmed, filter: { ...EMPTY_FILTER, ...filter } })
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  async applyLook(ids: string[], preset: string): Promise<Catalog> {
    for (const photo of this.photosById(ids)) {
      photo.edits = { ...sanitizeEdits(photo.edits), preset, presetStrength: photo.edits.presetStrength || 70 }
    }
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  async setXmpSidecars(enabled: boolean): Promise<Catalog> {
    this.library.xmpSidecars = enabled
    if (enabled) {
      for (const photo of this.catalog.photos) await writeSidecar(photo)
    }
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
    return this.getCatalog()
  }

  private photosById(ids: string[]): PhotoRecord[] {
    const wanted = new Set(ids)
    return this.getCatalog().photos.filter((photo) => wanted.has(photo.id))
  }

  private async afterLibraryChange(ids: string[]): Promise<void> {
    if (this.library.xmpSidecars) {
      for (const photo of this.photosById(ids)) await writeSidecar(photo)
    }
    await this.persist()
    this.emit('catalog:update', this.getCatalog())
  }

  private ensureSmartAlbum(): void {
    if (this.library.smartAlbums.some((album) => album.name === 'Alle 5 Sterne von heute')) return
    this.library.smartAlbums.push({
      id: 'smart-today-5',
      name: 'Alle 5 Sterne von heute',
      filter: { ...EMPTY_FILTER, minStars: 5, date: 'today' }
    })
  }

  private startWatchers(): void {
    for (const watcher of this.watchers) watcher.close()
    this.watchers = []
    for (const folder of this.library.folders) {
      try {
        const watcher = watch(folder, { recursive: true }, () => {
          if (this.watchTimer) clearTimeout(this.watchTimer)
          this.watchTimer = setTimeout(() => {
            void this.importPaths([folder])
          }, 800)
        })
        this.watchers.push(watcher)
      } catch {
        /* Ordner nicht beobachtbar */
      }
    }
  }
}

function isImportablePath(target: string): boolean {
  if (typeof target !== 'string' || target.length === 0 || target.length > 4096 || target.includes('\0')) return false
  if (!isAbsolute(target)) return false
  return existsSync(target)
}

export function samplesDirectory(): string | null {
  const candidates = [join(app.getAppPath(), 'beispiele'), join(process.resourcesPath, 'beispiele')]
  return candidates.find((directory) => existsSync(directory)) ?? null
}

async function uniqueFile(directory: string, fileName: string, reserved?: Set<string>): Promise<string> {
  const extension = extname(fileName)
  const base = fileName.slice(0, fileName.length - extension.length)
  let candidate = join(directory, fileName)
  let index = 2
  while (existsSync(candidate) || reserved?.has(candidate)) {
    candidate = join(directory, `${base}-${index}${extension}`)
    index += 1
  }
  reserved?.add(candidate)
  return candidate
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function shortError(error: unknown): string {
  const message = error instanceof Error ? error.message : 'unbekannter Fehler'
  return message.replace(/\s+/g, ' ').slice(0, 160)
}
