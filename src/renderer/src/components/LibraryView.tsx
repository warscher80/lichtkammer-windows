import { memo, useEffect, useMemo, useState, type ReactNode } from 'react'
import { FolderOpen, Images, Save, Sparkles } from 'lucide-react'
import { MOTIF_LABELS } from '../../../shared/motif'
import type { Catalog, PhotoRecord, Settings } from '../../../shared/types'
import { COLOR_LABELS, EMPTY_FILTER, filterPhotos, type ColorLabel, type LibraryFilter } from '../../../shared/library'
import { LOOKS } from '../../../shared/looks'
import { VirtualGrid } from '@renderer/components/VirtualGrid'
import { thumbUrl } from '@renderer/lib/thumb'
import { Button } from '@renderer/components/ui/button'
import { Slider } from '@renderer/components/ui/slider'
import { formatPixels, formatScore } from '@renderer/lib/format'
import { cn } from '@renderer/lib/utils'

interface LibraryViewProps {
  photos: PhotoRecord[]
  catalog: Catalog
  onCatalog: (catalog: Catalog) => void
  settings: Settings
  selectedId: string | null
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  onSettings: (settings: Settings) => void
  onMarkBlurry: (id: string) => void
  onRemove: (id: string) => void
  onShowCulled: (which: 'blurry' | 'duplicate') => void
  onImportFolder: () => void
  onImportFiles: () => void
  onSamples: () => void
  onAutoPerfect: () => void
  onSelectBest: () => void
  onSaveAll: () => void
  busy: boolean
}

export function LibraryView(props: LibraryViewProps) {
  const [filter, setFilter] = useState<LibraryFilter>(EMPTY_FILTER)
  const [picked, setPicked] = useState<string[]>([])
  const [albumName, setAlbumName] = useState('')
  const [keyword, setKeyword] = useState('')
  const [people, setPeople] = useState<{ id: number; name: string; photoIds: string[] }[]>([])
  const [personName, setPersonName] = useState('')
  const [personId, setPersonId] = useState<number | null>(null)
  const albums = props.catalog.albums ?? []
  const smartAlbums = props.catalog.smartAlbums ?? []
  const kept = useMemo(
    () => filterPhotos(props.photos, filter, albums),
    [props.photos, filter, albums]
  )

  useEffect(() => {
    const query = filter.text.trim()
    if (!query) {
      if (filter.searchIds) setFilter((current) => ({ ...current, searchIds: undefined }))
      return
    }
    const timer = window.setTimeout(() => {
      void window.api.searchPhotos(query).then((ids) => {
        setFilter((current) => (current.text.trim() === query ? { ...current, searchIds: ids ?? undefined } : current))
      })
    }, 180)
    return () => window.clearTimeout(timer)
  }, [filter.text])

  useEffect(() => {
    void window.api.searchPeople().then(setPeople)
  }, [props.photos, props.busy])
  const blurry = props.photos.filter((photo) => photo.status === 'blurry').length
  const duplicates = props.photos.filter((photo) => photo.status === 'duplicate').length
  const selected = props.photos.find((photo) => photo.id === props.selectedId) ?? null
  const seriesSize = new Map<string, number>()
  for (const photo of props.photos) if (photo.groupId) seriesSize.set(photo.groupId, (seriesSize.get(photo.groupId) ?? 0) + 1)

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Enter' && props.selectedId && (event.target === document.body || (event.target as HTMLElement | null)?.hasAttribute?.('data-photo-card'))) {
        props.onOpen(props.selectedId)
        return
      }
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return
      const ids = picked.length > 0 ? picked : props.selectedId ? [props.selectedId] : []
      if (ids.length > 0 && event.key >= '0' && event.key <= '5') {
        void window.api.setRating(ids, Number(event.key)).then(props.onCatalog)
        return
      }
      const colorKey: Record<string, ColorLabel> = { '6': 'rot', '7': 'gelb', '8': 'gruen', '9': 'blau', l: 'lila', L: 'lila' }
      if (ids.length > 0 && colorKey[event.key]) {
        void window.api.setColor(ids, colorKey[event.key]).then(props.onCatalog)
        return
      }
      if (ids.length > 0 && (event.key === 'p' || event.key === 'P')) {
        void window.api.setFlag(ids, 'pick').then(props.onCatalog)
        return
      }
      if (ids.length > 0 && (event.key === 'x' || event.key === 'X')) {
        void window.api.setFlag(ids, 'reject').then(props.onCatalog)
        return
      }
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
      if (kept.length === 0) return
      const index = Math.max(0, kept.findIndex((photo) => photo.id === props.selectedId))
      const next = event.key === 'ArrowRight' ? (index + 1) % kept.length : (index - 1 + kept.length) % kept.length
      props.onSelect(kept[next].id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [kept, props])

  return (
    <div className="grid h-full min-h-0 grid-cols-[268px_minmax(0,1fr)]">
      <aside className="flex min-h-0 flex-col gap-5 overflow-auto border-r border-white/10 bg-panel px-4 py-4">
        <section>
          <h2 className="text-[11px] tracking-[0.16em] text-faint uppercase">Alben</h2>
          <button className="mt-2 block text-left text-[13px] text-ink-soft" onClick={() => setFilter(EMPTY_FILTER)}>Alle Fotos</button>
          {albums.map((album) => (
            <button
              key={album.id}
              className="mt-1 block w-full text-left text-[13px] text-ink"
              onClick={() => setFilter({ ...EMPTY_FILTER, albumId: album.id })}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault()
                const id = event.dataTransfer.getData('text/photo-id')
                const ids = picked.includes(id) ? picked : [id]
                void window.api.addToAlbum(album.id, ids).then(props.onCatalog)
              }}
            >
              {album.name} · {album.photoIds.length}
            </button>
          ))}
          <div className="mt-2 flex gap-1">
            <input className="min-w-0 flex-1 rounded bg-black/30 px-2 py-1 text-[12px]" value={albumName} placeholder="Neues Album" onChange={(event) => setAlbumName(event.target.value)} />
            <Button variant="outline" onClick={() => { void window.api.createAlbum(albumName).then(props.onCatalog); setAlbumName('') }}>Anlegen</Button>
          </div>
          <h2 className="mt-4 text-[11px] tracking-[0.16em] text-faint uppercase">Smarte Alben</h2>
          {smartAlbums.map((album) => (
            <button key={album.id} className="mt-1 block text-left text-[13px] text-brass" onClick={() => setFilter(album.filter)}>
              {album.name}
            </button>
          ))}
          <h2 className="mt-4 text-[11px] tracking-[0.16em] text-faint uppercase">Personen</h2>
          {people.length === 0 && <p className="mt-1 text-[12px] text-faint">Noch keine Gesichter. Die Suche läuft im Hintergrund.</p>}
          {people.map((person) => (
            <button key={person.id} className="mt-1 block text-left text-[13px] text-ink" onClick={() => { setPersonId(person.id); setFilter({ ...EMPTY_FILTER, searchIds: person.photoIds, text: person.name || `Person ${person.id}` }) }}>
              {person.name || `Person ${person.id}`} · {person.photoIds.length}
            </button>
          ))}
          {people[0] && (
            <div className="mt-2 flex gap-1">
              <input className="min-w-0 flex-1 rounded bg-black/30 px-2 py-1 text-[12px]" value={personName} placeholder="Person benennen" onChange={(event) => setPersonName(event.target.value)} />
              <Button variant="outline" onClick={() => { const target = personId ?? people[0].id; void window.api.namePerson(target, personName).then((catalog) => { props.onCatalog(catalog); void window.api.searchPeople().then(setPeople); setPersonName('') }) }}>Speichern</Button>
            </div>
          )}
          <button className="mt-2 block text-left text-[12px] text-brass" onClick={() => void window.api.importStartList().then(props.onCatalog)}>Startliste laden</button>
          <p className="mt-3 text-[11px] leading-relaxed text-faint">
            Tasten: 0–5 Sterne, 6 rot, 7 gelb, 8 grün, 9 blau, L lila, P behalten, X aussortieren.
          </p>
          <label className="mt-2 flex items-center gap-2 text-[12px] text-ink-soft">
            <input type="checkbox" checked={props.catalog.xmpSidecars === true} onChange={(event) => void window.api.setXmpSidecars(event.target.checked).then(props.onCatalog)} />
            Bewertung als XMP neben das Original
          </label>
        </section>
        <section>
          <h2 className="text-[11px] tracking-[0.16em] text-faint uppercase">Bestand</h2>
          <ul className="mt-2 space-y-1 text-[13px]">
            <Count label="Behalten" value={kept.length} tone="text-keep" />
            <button className="flex w-full justify-between py-1 text-left" onClick={() => props.onShowCulled('blurry')}>
              <span className="text-ink-soft">Unscharf</span>
              <span className="text-blur">{blurry}</span>
            </button>
            <button className="flex w-full justify-between py-1 text-left" onClick={() => props.onShowCulled('duplicate')}>
              <span className="text-ink-soft">Duplikate</span>
              <span className="text-brass">{duplicates}</span>
            </button>
          </ul>
        </section>
        <section className="space-y-4">
          <h2 className="text-[11px] tracking-[0.16em] text-faint uppercase">Schwellen</h2>
          <Threshold
            label="Unscharf unter"
            valueLabel={formatScore(props.settings.blurThreshold)}
            help="Niedrig sortiert nur deutlich weiche Bilder aus. Hoch ist strenger."
            min={0}
            max={80}
            step={1}
            value={props.settings.blurThreshold}
            onChange={(value) => props.onSettings({ ...props.settings, blurThreshold: value })}
          />
          <Threshold
            label="Duplikat-Toleranz"
            valueLabel={`${Math.round(props.settings.duplicateDistance)} / 64`}
            help="0 erkennt nur identische Hashes. 8 fasst Serienaufnahmen zusammen."
            min={0}
            max={20}
            step={1}
            value={props.settings.duplicateDistance}
            onChange={(value) => props.onSettings({ ...props.settings, duplicateDistance: value })}
          />
        </section>
        {selected && (
          <section className="mt-auto space-y-2 border-t border-white/10 pt-4">
            <div className="truncate text-[13px] text-ink">{selected.fileName}</div>
            <div className="text-[12px] text-ink-soft">
              {formatPixels(selected.width, selected.height)} · Schärfe {formatScore(selected.sharpnessScore)}
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <Button onClick={() => props.onOpen(selected.id)}>Bearbeiten</Button>
              <Button variant="ghost" onClick={() => props.onMarkBlurry(selected.id)}>
                Als unscharf markieren
              </Button>
              <Button variant="ghost" onClick={() => props.onRemove(selected.id)}>
                Aus der Bibliothek nehmen
              </Button>
            </div>
          </section>
        )}
      </aside>
      <div className="flex min-h-0 flex-col p-4">
        {props.photos.length === 0 ? (
          <EmptyLibrary
            total={props.photos.length}
            onImportFolder={props.onImportFolder}
            onImportFiles={props.onImportFiles}
            onSamples={props.onSamples}
          />
        ) : (
          <>
          <div className="mb-4 flex flex-wrap items-center gap-4 rounded-xl bg-gradient-to-r from-brass/20 to-brass/5 px-5 py-4 ring-1 ring-brass/40">
            <div className="min-w-[260px] flex-1">
              <div className="text-[16px] text-ink">{kept.length} {kept.length === 1 ? 'Foto' : 'Fotos'} bereit</div>
              <div className="mt-0.5 text-[13px] text-ink-soft">
                Ein Klick verbessert Licht und Farbe und wählt zu jedem Foto den passenden Look (Porträt, Landschaft, Nacht …). Danach „Alle sichern“.
              </div>
              <div className="mt-1 text-[13px] text-brass">
                {props.catalog.style?.ready ? 'Mein Stil ist bereit.' : `Stil lernt: ${props.catalog.style?.learned ?? 0}/${props.catalog.style?.needed ?? 20}`}
              </div>
            </div>
            <Button size="lg" onClick={props.onAutoPerfect} disabled={props.busy}>
              <Sparkles className="size-4" /> Automatisch perfekt
            </Button>
            <Button size="lg" variant="outline" disabled={props.busy || !props.catalog.style?.ready} onClick={() => void window.api.applyMyStyle().then(props.onCatalog)}>
              Mein Stil
            </Button>
            <Button size="lg" variant="ghost" onClick={() => void window.api.resetStyle().then(props.onCatalog)}>
              Stil zurücksetzen
            </Button>
            <Button size="lg" variant="outline" onClick={props.onSelectBest} disabled={props.busy}>
              Beste auswählen
            </Button>
            <Button size="lg" variant="outline" onClick={props.onSaveAll} disabled={props.busy}>
              <Save className="size-4" /> Alle sichern
            </Button>
          </div>
          <FilterBar filter={filter} onChange={setFilter} onSave={() => void window.api.saveSmartAlbum(filter.text || 'Mein Filter', filter).then(props.onCatalog)} />
          {picked.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-white/5 px-3 py-2 text-[12px]">
              <span>{picked.length} ausgewählt</span>
              <button onClick={() => void window.api.setRating(picked, 5).then(props.onCatalog)}>5 Sterne</button>
              <button onClick={() => void window.api.setColor(picked, 'rot').then(props.onCatalog)}>Rot</button>
              <input className="rounded bg-black/30 px-2 py-1" value={keyword} placeholder="Stichwort" onChange={(event) => setKeyword(event.target.value)} />
              <button onClick={() => void window.api.setKeywords(picked, keyword.split(',')).then(props.onCatalog)}>Stichwort setzen</button>
              <select className="rounded bg-black/30 px-2 py-1" defaultValue="" onChange={(event) => { if (event.target.value) void window.api.applyLook(picked, event.target.value).then(props.onCatalog) }}>
                <option value="">Look</option>
                {LOOKS.map((look) => <option key={look.id} value={look.id}>{look.name}</option>)}
              </select>
              <button onClick={() => void window.api.autoPerfect(picked).then(props.onCatalog)}>Automatisch perfekt</button>
              <button
                onClick={() => {
                  void window.api.chooseOutputDir().then((directory) => {
                    if (!directory) return
                    return window.api.exportPhotos({ directory, format: 'jpeg', quality: 92, scope: 'selected', selectedIds: picked })
                  })
                }}
              >
                Exportieren
              </button>
            </div>
          )}
          <VirtualGrid
            items={kept}
            minTile={210}
            rowHeight={196}
            keyOf={(photo) => photo.id}
            render={(photo) => (
              <div
                draggable
                onDragStart={(event) => event.dataTransfer.setData('text/photo-id', photo.id)}
                onClick={(event) => {
                  if (event.ctrlKey || event.metaKey) {
                    setPicked((current) => current.includes(photo.id) ? current.filter((id) => id !== photo.id) : [...current, photo.id])
                  } else setPicked([photo.id])
                }}
              >
                <PhotoTile
                  photo={photo}
                  series={photo.groupId ? seriesSize.get(photo.groupId) ?? 0 : 0}
                  selected={photo.id === props.selectedId || picked.includes(photo.id)}
                  src={thumbUrl(photo)}
                  onSelect={props.onSelect}
                  onOpen={props.onOpen}
                />
              </div>
            )}
          />
          </>
        )}
      </div>
    </div>
  )
}

function FilterBar(props: { filter: LibraryFilter; onChange: (filter: LibraryFilter) => void; onSave: () => void }) {
  const set = (patch: Partial<LibraryFilter>): void => props.onChange({ ...props.filter, ...patch })
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px]">
      <input className="min-w-[220px] flex-1 rounded bg-black/30 px-2 py-1" placeholder="Hund, Berge, Name, Startnummer" value={props.filter.text} onChange={(event) => set({ text: event.target.value, searchIds: undefined })} />
      <select className="rounded bg-black/30 px-2 py-1" value={props.filter.minStars} onChange={(event) => set({ minStars: Number(event.target.value) })}>
        <option value={0}>Sterne</option>
        {[1, 2, 3, 4, 5].map((star) => <option key={star} value={star}>{star}+ Sterne</option>)}
      </select>
      <select className="rounded bg-black/30 px-2 py-1" value={props.filter.color} onChange={(event) => set({ color: event.target.value as LibraryFilter['color'] })}>
        <option value="">Farbe</option>
        {COLOR_LABELS.map((color) => <option key={color.id} value={color.id}>{color.name}</option>)}
      </select>
      <select className="rounded bg-black/30 px-2 py-1" value={props.filter.flag} onChange={(event) => set({ flag: event.target.value as LibraryFilter['flag'] })}>
        <option value="">Flagge</option>
        <option value="pick">Auswahl</option>
        <option value="reject">Aussortiert</option>
      </select>
      <select className="rounded bg-black/30 px-2 py-1" value={props.filter.date} onChange={(event) => set({ date: event.target.value as LibraryFilter['date'] })}>
        <option value="">Datum</option>
        <option value="today">Heute</option>
        <option value="week">Diese Woche</option>
      </select>
      <input className="w-24 rounded bg-black/30 px-2 py-1" placeholder="Kamera" value={props.filter.camera} onChange={(event) => set({ camera: event.target.value })} />
      <input className="w-24 rounded bg-black/30 px-2 py-1" placeholder="Objektiv" value={props.filter.lens} onChange={(event) => set({ lens: event.target.value })} />
      <input className="w-16 rounded bg-black/30 px-2 py-1" placeholder="ISO ab" value={props.filter.isoMin || ''} onChange={(event) => set({ isoMin: Number(event.target.value) || 0 })} />
      <input className="w-20 rounded bg-black/30 px-2 py-1" placeholder="Dateityp" value={props.filter.fileType} onChange={(event) => set({ fileType: event.target.value })} />
      <input className="w-24 rounded bg-black/30 px-2 py-1" placeholder="Stichwort" value={props.filter.keyword} onChange={(event) => set({ keyword: event.target.value })} />
      <button className="text-brass" onClick={props.onSave}>Als smartes Album</button>
    </div>
  )
}

function Count({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <li className="flex justify-between py-1">
      <span className="text-ink-soft">{label}</span>
      <span className={tone}>{value}</span>
    </li>
  )
}

function Threshold(props: {
  label: string
  valueLabel: string
  help: string
  min: number
  max: number
  step: number
  value: number
  onChange: (value: number) => void
}) {
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between text-[13px]">
        <span>{props.label}</span>
        <span className="text-brass">{props.valueLabel}</span>
      </div>
      <Slider
        min={props.min}
        max={props.max}
        step={props.step}
        value={[props.value]}
        onValueChange={([value]) => props.onChange(value)}
        aria-label={props.label}
      />
      <p className="mt-2 text-[11px] leading-relaxed text-faint">{props.help}</p>
    </div>
  )
}

const PhotoTile = memo(function PhotoTile(props: {
  photo: PhotoRecord
  series: number
  selected: boolean
  src: string
  onSelect: (id: string) => void
  onOpen: (id: string) => void
}) {
  return (
    <button
      data-photo-card
      title="Doppelklick zum Bearbeiten"
      className={cn(
        'overflow-hidden rounded-lg bg-[#0c0d10] text-left ring-1 transition',
        props.selected ? 'ring-brass' : 'ring-white/10 hover:ring-white/25'
      )}
      onClick={() => props.onSelect(props.photo.id)}
      onDoubleClick={() => props.onOpen(props.photo.id)}
    >
      <div className="flex aspect-[3/2] items-center justify-center">
        <img src={props.src} alt="" loading="lazy" decoding="async" className="h-full w-full object-contain" />
      </div>
      <div className="flex items-center justify-between gap-2 px-2.5 py-2">
        <div className="min-w-0">
          <div className="truncate text-[12px]">{props.photo.fileName}</div>
          <div className="text-[11px] text-faint">
            {'★'.repeat(props.photo.rating ?? 0)}{props.photo.color ? ` · ${props.photo.color}` : ''} · Schärfe {formatScore(props.photo.sharpnessScore)}
          </div>
        </div>
        {props.series > 1 && (
          <span className="shrink-0 rounded bg-keep/15 px-1.5 py-0.5 text-[10px] text-keep" title="Aus einer Serie ähnlicher Fotos wurde automatisch die beste Aufnahme behalten">
            Beste von {props.series}
          </span>
        )}
        {props.photo.motif && props.photo.motif !== 'other' && !props.series && (
          <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-ink-soft">{MOTIF_LABELS[props.photo.motif]}</span>
        )}
        {props.photo.developedFrom === 'sensor' && (
          <span className="shrink-0 rounded bg-brass/15 px-1.5 py-0.5 text-[10px] tracking-wide text-brass uppercase">
            RAW
          </span>
        )}
        {props.photo.developedFrom === 'embedded-preview' && (
          <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] tracking-wide text-ink-soft uppercase">
            Vorschau
          </span>
        )}
      </div>
    </button>
  )
}, (a, b) =>
  a.src === b.src &&
  a.selected === b.selected &&
  a.onSelect === b.onSelect &&
  a.onOpen === b.onOpen &&
  a.photo.fileName === b.photo.fileName &&
  a.photo.sharpnessScore === b.photo.sharpnessScore &&
  a.photo.developedFrom === b.photo.developedFrom &&
  a.photo.motif === b.photo.motif &&
  a.photo.rating === b.photo.rating &&
  a.photo.color === b.photo.color &&
  a.series === b.series
)

function EmptyLibrary(props: {
  total: number
  onImportFolder: () => void
  onImportFiles: () => void
  onSamples: () => void
}) {
  if (props.total > 0) {
    return (
      <div className="flex h-full items-center justify-center text-center text-ink-soft">
        <div>
          <p className="text-ink">Alle Fotos liegen in „Aussortiert“.</p>
          <p className="mt-1 text-[13px]">Schwellen lockern oder Bilder wiederherstellen.</p>
        </div>
      </div>
    )
  }
  return (
    <div className="flex h-full items-center justify-center">
      <div className="max-w-xl text-center">
        <p className="wordmark text-5xl text-ink">Willkommen in der Lichtkammer.</p>
        <p className="mt-4 text-[15px] leading-relaxed text-ink-soft">
          So einfach geht’s: 1. Fotos holen · 2. „Automatisch perfekt“ klicken · 3. Wenn du magst: Foto doppelklicken, Look antippen
          (Tasten 1–9) · 4. „Alle sichern“. Unscharfe und doppelte Fotos sortiert Lichtkammer von selbst aus.
          Deine Originale werden nie verändert.
        </p>
        <div className="mt-8 grid grid-cols-3 gap-3">
          <BigAction icon={<FolderOpen className="size-7" />} label="Ordner öffnen" onClick={props.onImportFolder} />
          <BigAction icon={<Images className="size-7" />} label="Fotos auswählen" onClick={props.onImportFiles} />
          <BigAction icon={<Sparkles className="size-7" />} label="Beispiele ansehen" onClick={props.onSamples} />
        </div>
        <p className="mt-6 text-[12px] text-faint">
          Oder einfach einen Ordner hierher ziehen. JPG, PNG, TIFF, WEBP und RAW (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2).
        </p>
      </div>
    </div>
  )
}

function BigAction(props: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      className="flex flex-col items-center gap-3 rounded-xl bg-white/5 px-4 py-6 text-[14px] text-ink ring-1 ring-white/10 transition hover:bg-white/10 hover:ring-brass/60"
      onClick={props.onClick}
    >
      <span className="text-brass">{props.icon}</span>
      {props.label}
    </button>
  )
}
