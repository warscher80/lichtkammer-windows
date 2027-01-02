import type { ElectronAPI } from '@electron-toolkit/preload'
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

export interface LichtkammerApi {
  getCatalog: () => Promise<Catalog>
  importDialog: (kind: 'files' | 'folder') => Promise<void>
  importSamples: () => Promise<void>
  setSettings: (settings: Settings) => Promise<Catalog>
  setEdits: (id: string, edits: EditParams) => Promise<void>
  applyAuto: (id: string) => Promise<Catalog>
  autoPerfect: (ids?: string[]) => Promise<Catalog>
  applyMyStyle: (ids?: string[]) => Promise<Catalog>
  styleWhy: (id: string) => Promise<string>
  resetStyle: () => Promise<Catalog>
  applyEditsTo: (source: EditParams, ids: string[]) => Promise<Catalog>
  resetEdits: (id: string) => Promise<Catalog>
  restore: (ids: string[]) => Promise<Catalog>
  markBlurry: (ids: string[]) => Promise<Catalog>
  selectBest: () => Promise<Catalog>
  setFavorite: (id: string) => Promise<Catalog>
  trashRejected: () => Promise<Catalog>
  snowWhite: (id: string, burst: boolean) => Promise<Catalog>
  setRating: (ids: string[], rating: number) => Promise<Catalog>
  setColor: (ids: string[], color: string | null) => Promise<Catalog>
  setFlag: (ids: string[], flag: 'pick' | 'reject' | null) => Promise<Catalog>
  setKeywords: (ids: string[], keywords: string[]) => Promise<Catalog>
  createAlbum: (name: string) => Promise<Catalog>
  addToAlbum: (albumId: string, ids: string[]) => Promise<Catalog>
  saveSmartAlbum: (name: string, filter: unknown) => Promise<Catalog>
  setXmpSidecars: (enabled: boolean) => Promise<Catalog>
  searchPhotos: (query: string) => Promise<string[] | null>
  searchPeople: () => Promise<{ id: number; name: string; photoIds: string[] }[]>
  namePerson: (cluster: number, name: string) => Promise<Catalog>
  importStartList: () => Promise<Catalog>
  indexLibrary: () => Promise<void>
  applyLook: (ids: string[], preset: string) => Promise<Catalog>
  removeFromLibrary: (ids: string[]) => Promise<Catalog>
  preview: (
    id: string,
    edits: EditParams | null,
    maxEdge: number,
    options?: { ignoreCrop?: boolean; purpose?: string }
  ) => Promise<PreviewPayload | null>
  lookPreviews: (id: string, edits: EditParams) => Promise<string[] | null>
  prepareMaskModels: () => Promise<void>
  createMask: (id: string, kind: MaskKind) => Promise<Catalog>
  maskOverlay: (id: string, maskId: string, maxEdge: number) => Promise<MaskOverlayPayload | null>
  maskRaster: (id: string, maskId: string, maxEdge: number, ignoreCrop?: boolean) => Promise<MaskRasterPayload | null>
  readLicenses: () => Promise<string>
  saveAll: () => Promise<ExportResult | null>
  chooseOutputDir: () => Promise<string | null>
  exportPhotos: (options: ExportOptions) => Promise<ExportResult>
  copyCulled: () => Promise<CopyResult>
  showPath: (target: string) => Promise<void>
  cancelJob: () => Promise<void>
  onCatalog: (callback: (catalog: Catalog) => void) => () => void
  onProgress: (callback: (progress: JobProgress) => void) => () => void
  onNotice: (callback: (notice: Notice) => void) => () => void
  getUpdateState: () => Promise<UpdateState>
  checkForUpdates: () => Promise<UpdateState>
  installUpdate: () => Promise<void>
  onUpdateState: (callback: (state: UpdateState) => void) => () => void
  onExportRequest: (callback: () => void) => () => void
  onLicensesRequest: (callback: () => void) => () => void
}

declare global {
  interface Window {
    electron: ElectronAPI
    api: LichtkammerApi
  }
}
