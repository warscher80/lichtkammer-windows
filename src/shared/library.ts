import type { PhotoRecord } from './types'

export type ColorLabel = 'rot' | 'gelb' | 'gruen' | 'blau' | 'lila'
export type PhotoFlag = 'pick' | 'reject'

export const COLOR_LABELS: { id: ColorLabel; name: string; key: string; swatch: string }[] = [
  { id: 'rot', name: 'Rot', key: '6', swatch: '#e5484d' },
  { id: 'gelb', name: 'Gelb', key: '7', swatch: '#f2d23c' },
  { id: 'gruen', name: 'Grün', key: '8', swatch: '#4cc35a' },
  { id: 'blau', name: 'Blau', key: '9', swatch: '#3b82f6' },
  { id: 'lila', name: 'Lila', key: 'L', swatch: '#8b5cf6' }
]

export interface LibraryFilter {
  text: string
  minStars: number
  color: ColorLabel | ''
  flag: PhotoFlag | ''
  date: '' | 'today' | 'week'
  camera: string
  lens: string
  isoMin: number
  isoMax: number
  fileType: string
  keyword: string
  albumId: string
  /** Treffer der KI-Suche. Gesetzt, sobald die Bibliothek indexiert ist. */
  searchIds?: string[]
}

export const EMPTY_FILTER: LibraryFilter = {
  text: '',
  minStars: 0,
  color: '',
  flag: '',
  date: '',
  camera: '',
  lens: '',
  isoMin: 0,
  isoMax: 0,
  fileType: '',
  keyword: '',
  albumId: ''
}

export interface Album {
  id: string
  name: string
  photoIds: string[]
}

export interface SmartAlbum {
  id: string
  name: string
  filter: LibraryFilter
}

export function photoFlag(photo: PhotoRecord): PhotoFlag | null {
  if (photo.flag === 'pick' || photo.flag === 'reject') return photo.flag
  if (photo.status === 'kept') return 'pick'
  if (photo.status === 'blurry' || photo.status === 'duplicate') return 'reject'
  return null
}

export function matchesFilter(photo: PhotoRecord, filter: LibraryFilter, albumPhotoIds?: Set<string>, now = Date.now()): boolean {
  if (filter.albumId && albumPhotoIds && !albumPhotoIds.has(photo.id)) return false
  if (filter.minStars > 0 && (photo.rating ?? 0) < filter.minStars) return false
  if (filter.color && photo.color !== filter.color) return false
  if (filter.flag && photoFlag(photo) !== filter.flag) return false
  if (filter.camera && !(photo.camera ?? '').toLowerCase().includes(filter.camera.toLowerCase())) return false
  if (filter.lens && !(photo.lens ?? '').toLowerCase().includes(filter.lens.toLowerCase())) return false
  if (filter.fileType && photo.ext.replace('.', '') !== filter.fileType.replace('.', '').toLowerCase()) return false
  if (filter.keyword) {
    const wanted = filter.keyword.toLowerCase()
    if (!(photo.keywords ?? []).some((word) => word.toLowerCase().includes(wanted))) return false
  }
  if (filter.isoMin > 0 && (photo.iso ?? 0) < filter.isoMin) return false
  if (filter.isoMax > 0 && (photo.iso ?? 0) > filter.isoMax) return false
  const stamp = photo.capturedAt ?? photo.importedAt
  if (filter.date === 'today') {
    const start = new Date(now)
    start.setHours(0, 0, 0, 0)
    if (stamp < start.getTime()) return false
  }
  if (filter.date === 'week' && stamp < now - 7 * 24 * 60 * 60 * 1000) return false
  if (filter.searchIds) {
    if (!filter.searchIds.includes(photo.id)) return false
  } else if (filter.text) {
    const hay = `${photo.fileName} ${photo.camera ?? ''} ${photo.lens ?? ''} ${(photo.keywords ?? []).join(' ')}`.toLowerCase()
    if (!hay.includes(filter.text.toLowerCase())) return false
  }
  return true
}

export function filterPhotos(photos: PhotoRecord[], filter: LibraryFilter, albums: Album[], now = Date.now()): PhotoRecord[] {
  const album = filter.albumId ? albums.find((item) => item.id === filter.albumId) : undefined
  const ids = album ? new Set(album.photoIds) : undefined
  return photos.filter((photo) => matchesFilter(photo, filter, ids, now))
}
