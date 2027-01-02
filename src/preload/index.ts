import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type {
  Catalog,
  CopyResult,
  EditParams,
  ExportOptions,
  ExportResult,
  JobProgress,
  MaskOverlayPayload,
  MaskRasterPayload,
  Notice,
  PreviewPayload,
  Settings,
  UpdateState
} from '../shared/types'
import type { MaskKind } from '../shared/masks'

const api = {
  getCatalog: (): Promise<Catalog> => ipcRenderer.invoke('catalog:get'),
  importDialog: (kind: 'files' | 'folder'): Promise<void> => ipcRenderer.invoke('import:dialog', kind),
  importSamples: (): Promise<void> => ipcRenderer.invoke('import:samples'),
  setSettings: (settings: Settings): Promise<Catalog> => ipcRenderer.invoke('settings:set', settings),
  setEdits: (id: string, edits: EditParams): Promise<void> => ipcRenderer.invoke('edits:set', id, edits),
  applyAuto: (id: string): Promise<Catalog> => ipcRenderer.invoke('edits:auto', id),
  autoPerfect: (ids?: string[]): Promise<Catalog> => ipcRenderer.invoke('edits:autoPerfect', ids),
  applyMyStyle: (ids?: string[]): Promise<Catalog> => ipcRenderer.invoke('style:apply', ids),
  styleWhy: (id: string): Promise<string> => ipcRenderer.invoke('style:why', id),
  resetStyle: (): Promise<Catalog> => ipcRenderer.invoke('style:reset'),
  applyEditsTo: (source: EditParams, ids: string[]): Promise<Catalog> => ipcRenderer.invoke('edits:applyTo', source, ids),
  resetEdits: (id: string): Promise<Catalog> => ipcRenderer.invoke('edits:reset', id),
  restore: (ids: string[]): Promise<Catalog> => ipcRenderer.invoke('photos:restore', ids),
  markBlurry: (ids: string[]): Promise<Catalog> => ipcRenderer.invoke('photos:blurry', ids),
  selectBest: (): Promise<Catalog> => ipcRenderer.invoke('race:select'),
  setFavorite: (id: string): Promise<Catalog> => ipcRenderer.invoke('race:favorite', id),
  trashRejected: (): Promise<Catalog> => ipcRenderer.invoke('race:trash'),
  snowWhite: (id: string, burst: boolean): Promise<Catalog> => ipcRenderer.invoke('snow:white', id, burst),
  setRating: (ids: string[], rating: number): Promise<Catalog> => ipcRenderer.invoke('library:rating', ids, rating),
  setColor: (ids: string[], color: string | null): Promise<Catalog> => ipcRenderer.invoke('library:color', ids, color),
  setFlag: (ids: string[], flag: 'pick' | 'reject' | null): Promise<Catalog> => ipcRenderer.invoke('library:flag', ids, flag),
  setKeywords: (ids: string[], keywords: string[]): Promise<Catalog> => ipcRenderer.invoke('library:keywords', ids, keywords),
  createAlbum: (name: string): Promise<Catalog> => ipcRenderer.invoke('library:album', name),
  addToAlbum: (albumId: string, ids: string[]): Promise<Catalog> => ipcRenderer.invoke('library:albumAdd', albumId, ids),
  saveSmartAlbum: (name: string, filter: unknown): Promise<Catalog> => ipcRenderer.invoke('library:smart', name, filter),
  setXmpSidecars: (enabled: boolean): Promise<Catalog> => ipcRenderer.invoke('library:xmp', enabled),
  searchPhotos: (query: string): Promise<string[] | null> => ipcRenderer.invoke('search:query', query),
  searchPeople: (): Promise<{ id: number; name: string; photoIds: string[] }[]> => ipcRenderer.invoke('search:people'),
  namePerson: (cluster: number, name: string): Promise<Catalog> => ipcRenderer.invoke('search:name', cluster, name),
  importStartList: (): Promise<Catalog> => ipcRenderer.invoke('search:startList'),
  indexLibrary: (): Promise<void> => ipcRenderer.invoke('search:index'),
  applyLook: (ids: string[], preset: string): Promise<Catalog> => ipcRenderer.invoke('library:look', ids, preset),
  removeFromLibrary: (ids: string[]): Promise<Catalog> => ipcRenderer.invoke('photos:remove', ids),
  preview: (
    id: string,
    edits: EditParams | null,
    maxEdge: number,
    options?: { ignoreCrop?: boolean; purpose?: string }
  ): Promise<PreviewPayload | null> => ipcRenderer.invoke('preview', id, edits, maxEdge, options ?? {}),
  lookPreviews: (id: string, edits: EditParams): Promise<string[] | null> => ipcRenderer.invoke('looks', id, edits),
  prepareMaskModels: (): Promise<void> => ipcRenderer.invoke('masks:prepare'),
  createMask: (id: string, kind: MaskKind): Promise<Catalog> => ipcRenderer.invoke('masks:create', id, kind),
  maskOverlay: (id: string, maskId: string, maxEdge: number): Promise<MaskOverlayPayload | null> =>
    ipcRenderer.invoke('masks:overlay', id, maskId, maxEdge),
  maskRaster: (id: string, maskId: string, maxEdge: number, ignoreCrop?: boolean): Promise<MaskRasterPayload | null> =>
    ipcRenderer.invoke('masks:raster', id, maskId, maxEdge, ignoreCrop === true),
  readLicenses: (): Promise<string> => ipcRenderer.invoke('licenses:read'),
  saveAll: (): Promise<ExportResult | null> => ipcRenderer.invoke('save:all'),
  chooseOutputDir: (): Promise<string | null> => ipcRenderer.invoke('dialog:directory'),
  exportPhotos: (options: ExportOptions): Promise<ExportResult> => ipcRenderer.invoke('export', options),
  copyCulled: (): Promise<CopyResult> => ipcRenderer.invoke('culled:copy'),
  showPath: (target: string): Promise<void> => ipcRenderer.invoke('shell:show', target),
  cancelJob: (): Promise<void> => ipcRenderer.invoke('job:cancel'),
  onCatalog: (callback: (catalog: Catalog) => void): (() => void) => subscribe('catalog:update', callback),
  onProgress: (callback: (progress: JobProgress) => void): (() => void) => subscribe('job:progress', callback),
  onNotice: (callback: (notice: Notice) => void): (() => void) => subscribe('notice', callback),
  getUpdateState: (): Promise<UpdateState> => ipcRenderer.invoke('update:get'),
  checkForUpdates: (): Promise<UpdateState> => ipcRenderer.invoke('update:check'),
  installUpdate: (): Promise<void> => ipcRenderer.invoke('update:install'),
  onUpdateState: (callback: (state: UpdateState) => void): (() => void) => subscribe('update:state', callback),
  gpuTestNext: (): Promise<unknown> => ipcRenderer.invoke('gputest:next'),
  gpuTestInfo: (info: Record<string, unknown>): Promise<void> => ipcRenderer.invoke('gputest:info', info),
  gpuTestSubmit: (pixels: Uint8Array, ms: number): Promise<void> => ipcRenderer.invoke('gputest:submit', pixels, ms),
  onExportRequest: (callback: () => void): (() => void) => subscribe('menu:export', callback),
  onLicensesRequest: (callback: () => void): (() => void) => subscribe('menu:licenses', callback)
}

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => {
    callback(payload)
  }
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('electron', electronAPI)
  contextBridge.exposeInMainWorld('api', api)
} else {
  // @ts-expect-error preload fallback
  window.electron = electronAPI
  // @ts-expect-error preload fallback
  window.api = api
}

window.addEventListener('dragover', (event) => {
  event.preventDefault()
})

window.addEventListener('drop', (event) => {
  event.preventDefault()
  const files = Array.from(event.dataTransfer?.files ?? [])
  const paths = files
    .map((file) => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    })
    .filter((filePath) => filePath.length > 0)
  if (paths.length > 0) void ipcRenderer.invoke('import:paths', paths)
})
