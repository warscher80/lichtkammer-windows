import { useEffect, useMemo, useState } from 'react'
import type { PhotoRecord } from '../../../shared/types'
import { thumbUrl } from '@renderer/lib/thumb'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'

interface RaceViewProps {
  photos: PhotoRecord[]
  onFavorite: (id: string) => void
  onPick: (id: string) => void
  onReject: (id: string) => void
  onTrash: () => void
  onSelectBest: () => void
  busy: boolean
}

export function RaceView(props: RaceViewProps) {
  const bursts = useMemo(() => {
    const map = new Map<string, PhotoRecord[]>()
    for (const photo of props.photos) {
      const key = photo.burstId ?? photo.id
      const list = map.get(key)
      if (list) list.push(photo)
      else map.set(key, [photo])
    }
    return [...map.values()]
  }, [props.photos])
  const flat = bursts.flat()
  const [cursor, setCursor] = useState(0)
  const current = flat[Math.min(cursor, Math.max(0, flat.length - 1))]

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!current) return
      if (event.key === 'p' || event.key === 'P') props.onPick(current.id)
      else if (event.key === 'x' || event.key === 'X') props.onReject(current.id)
      else if (event.key === 'ArrowRight') setCursor((value) => Math.min(flat.length - 1, value + 1))
      else if (event.key === 'ArrowLeft') setCursor((value) => Math.max(0, value - 1))
      else if (event.key === 'ArrowDown') setCursor((value) => Math.min(flat.length - 1, value + 4))
      else if (event.key === 'ArrowUp') setCursor((value) => Math.max(0, value - 4))
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [current, flat.length, props])

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3">
        <Button onClick={props.onSelectBest} disabled={props.busy}>Beste auswählen</Button>
        <Button
          variant="outline"
          disabled={props.busy}
          onClick={() => {
            if (window.confirm('Aussortierte Fotos in den Papierkorb verschieben? Die Originale lassen sich dort wiederherstellen.')) {
              props.onTrash()
            }
          }}
        >
          In Papierkorb verschieben
        </Button>
        <span className="text-[12px] text-ink-soft">P behalten · X aussortieren · Pfeile wechseln · Klick macht Favorit</span>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
        {bursts.map((burst, burstIndex) => (
          <section key={burst[0]?.burstId ?? burst[0]?.id} className="rounded-xl bg-white/4 p-3">
            <div className="mb-2 text-[12px] text-ink-soft">Serie {burstIndex + 1} · {burst.length} Fotos</div>
            <div className="flex gap-2 overflow-x-auto">
              {burst.map((photo) => {
                const index = flat.findIndex((item) => item.id === photo.id)
                return (
                  <button
                    key={photo.id}
                    className={cn(
                      'relative w-44 shrink-0 overflow-hidden rounded-lg ring-2',
                      photo.favorite ? 'ring-brass' : 'ring-transparent',
                      current?.id === photo.id && 'outline outline-2 outline-white/70',
                      photo.status !== 'kept' && 'opacity-60'
                    )}
                    onClick={() => {
                      setCursor(index)
                      props.onFavorite(photo.id)
                    }}
                  >
                    <img src={thumbUrl(photo)} alt="" className="h-28 w-full object-cover" />
                    <div className="px-2 py-1 text-left text-[11px] text-ink">
                      {photo.favorite ? 'Favorit' : photo.status === 'kept' ? 'Auswahl' : 'Aussortieren'}
                      {photo.raceScore != null ? ` · ${photo.raceScore}` : ''}
                    </div>
                  </button>
                )
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
