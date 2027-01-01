import { DatabaseSync } from 'node:sqlite'
import type { Album, SmartAlbum } from '../shared/library'
import { DEFAULT_SETTINGS, type Catalog, type PhotoRecord, type Settings } from '../shared/types'

export interface LibraryState {
  albums: Album[]
  smartAlbums: SmartAlbum[]
  folders: string[]
  xmpSidecars: boolean
}

export class CatalogDb {
  private readonly db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS photos (
        id TEXT PRIMARY KEY,
        path TEXT UNIQUE NOT NULL,
        rating INTEGER NOT NULL DEFAULT 0,
        color TEXT,
        flag TEXT,
        keywords TEXT NOT NULL DEFAULT '[]',
        camera TEXT,
        lens TEXT,
        iso INTEGER,
        captured_at INTEGER,
        ext TEXT,
        file_name TEXT,
        record TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS photos_rating ON photos(rating);
      CREATE INDEX IF NOT EXISTS photos_captured ON photos(captured_at);
      CREATE TABLE IF NOT EXISTS albums (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS album_photos (album_id TEXT NOT NULL, photo_id TEXT NOT NULL, PRIMARY KEY (album_id, photo_id));
      CREATE TABLE IF NOT EXISTS smart_albums (id TEXT PRIMARY KEY, name TEXT NOT NULL, filter TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS folders (path TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `)
  }

  load(): { catalog: Catalog; library: LibraryState } | null {
    const rows = this.db.prepare('SELECT record FROM photos').all() as { record: string }[]
    if (rows.length === 0 && !this.meta('settings')) return null
    const settings = parse<Settings>(this.meta('settings')) ?? { ...DEFAULT_SETTINGS }
    const photos = rows.map((row) => JSON.parse(row.record) as PhotoRecord)
    const albums = (this.db.prepare('SELECT id, name FROM albums').all() as { id: string; name: string }[]).map((album) => ({
      id: album.id,
      name: album.name,
      photoIds: (this.db.prepare('SELECT photo_id FROM album_photos WHERE album_id = ?').all(album.id) as { photo_id: string }[]).map(
        (row) => row.photo_id
      )
    }))
    const smartAlbums = (this.db.prepare('SELECT id, name, filter FROM smart_albums').all() as { id: string; name: string; filter: string }[]).map(
      (row) => ({ id: row.id, name: row.name, filter: JSON.parse(row.filter) })
    )
    const folders = (this.db.prepare('SELECT path FROM folders').all() as { path: string }[]).map((row) => row.path)
    return {
      catalog: { version: 1, settings, photos },
      library: { albums, smartAlbums, folders, xmpSidecars: this.meta('xmp') === '1' }
    }
  }

  save(catalog: Catalog, library: LibraryState): void {
    this.db.exec('BEGIN')
    try {
      this.db.exec('DELETE FROM photos')
      const insert = this.db.prepare(`
        INSERT INTO photos (id, path, rating, color, flag, keywords, camera, lens, iso, captured_at, ext, file_name, record)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      for (const photo of catalog.photos) {
        insert.run(
          photo.id,
          photo.sourcePath,
          photo.rating ?? 0,
          photo.color ?? null,
          photo.flag ?? null,
          JSON.stringify(photo.keywords ?? []),
          photo.camera ?? null,
          photo.lens ?? null,
          photo.iso ?? null,
          photo.capturedAt ?? null,
          photo.ext,
          photo.fileName,
          JSON.stringify(photo)
        )
      }
      this.db.exec('DELETE FROM album_photos')
      this.db.exec('DELETE FROM albums')
      const albumInsert = this.db.prepare('INSERT INTO albums (id, name) VALUES (?, ?)')
      const link = this.db.prepare('INSERT OR IGNORE INTO album_photos (album_id, photo_id) VALUES (?, ?)')
      for (const album of library.albums) {
        albumInsert.run(album.id, album.name)
        for (const photoId of album.photoIds) link.run(album.id, photoId)
      }
      this.db.exec('DELETE FROM smart_albums')
      const smart = this.db.prepare('INSERT INTO smart_albums (id, name, filter) VALUES (?, ?, ?)')
      for (const album of library.smartAlbums) smart.run(album.id, album.name, JSON.stringify(album.filter))
      this.db.exec('DELETE FROM folders')
      const folder = this.db.prepare('INSERT INTO folders (path) VALUES (?)')
      for (const path of library.folders) folder.run(path)
      this.setMeta('settings', JSON.stringify(catalog.settings))
      this.setMeta('xmp', library.xmpSidecars ? '1' : '0')
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  close(): void {
    this.db.close()
  }

  private meta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined
    return row?.value ?? null
  }

  private setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }
}

function parse<T>(raw: string | null): T | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}
