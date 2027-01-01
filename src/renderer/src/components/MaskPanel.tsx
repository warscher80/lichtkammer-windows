import { useState } from 'react'
import type { MaskAdjustments, MaskKind, PhotoMask, PhotoRecord } from '../../../shared/types'
import { NEUTRAL_MASK_ADJUSTMENTS } from '../../../shared/types'
import { Button } from '@renderer/components/ui/button'
import { Slider } from '@renderer/components/ui/slider'
import { formatEdit } from '@renderer/lib/format'
import { cn } from '@renderer/lib/utils'

const MASK_FIELDS: {
  key: keyof MaskAdjustments
  label: string
  min: number
  max: number
  step: number
}[] = [
  { key: 'exposure', label: 'Belichtung', min: -2, max: 2, step: 0.05 },
  { key: 'contrast', label: 'Kontrast', min: -100, max: 100, step: 1 },
  { key: 'highlights', label: 'Lichter', min: -100, max: 100, step: 1 },
  { key: 'shadows', label: 'Tiefen', min: -100, max: 100, step: 1 },
  { key: 'temperature', label: 'Temperatur', min: -100, max: 100, step: 1 },
  { key: 'tint', label: 'Tint', min: -100, max: 100, step: 1 },
  { key: 'saturation', label: 'Sättigung', min: -100, max: 100, step: 1 },
  { key: 'clarity', label: 'Klarheit', min: -100, max: 100, step: 1 },
  { key: 'sharpen', label: 'Schärfe', min: 0, max: 100, step: 1 }
]

interface MaskPanelProps {
  photo: PhotoRecord
  selectedId: string | null
  brushMode: 'add' | 'erase'
  brushRadius: number
  creating: boolean
  onSelect: (id: string | null) => void
  onCreate: (kind: MaskKind) => void
  onChange: (masks: PhotoMask[], dragging: boolean) => void
  onBrushMode: (mode: 'add' | 'erase') => void
  onBrushRadius: (radius: number) => void
  onScrub: (scrubbing: boolean) => void
}

export function MaskPanel(props: MaskPanelProps) {
  const masks = props.photo.edits.masks ?? []
  const selected = masks.find((mask) => mask.id === props.selectedId) ?? null
  const [renaming, setRenaming] = useState<string | null>(null)

  const updateMask = (id: string, patch: Partial<PhotoMask>, dragging: boolean): void => {
    props.onChange(
      masks.map((mask) => (mask.id === id ? { ...mask, ...patch } : mask)),
      dragging
    )
  }

  return (
    <section className="space-y-3">
      <h3 className="text-[11px] tracking-[0.16em] text-faint uppercase">Masken</h3>
      <div className="grid grid-cols-2 gap-2">
        {(
          [
            ['sky', 'Himmel'],
            ['subject', 'Person'],
            ['background', 'Hintergrund'],
            ['brush', 'Pinsel']
          ] as const
        ).map(([kind, label]) => (
          <button
            key={kind}
            disabled={props.creating}
            onClick={() => props.onCreate(kind)}
            className="rounded-lg bg-brass px-3 py-3 text-[14px] font-semibold text-brass-ink hover:brightness-110 disabled:opacity-50"
          >
            {label}
          </button>
        ))}
      </div>
      <p className="text-[11px] leading-4 text-faint">
        Ein Tipp legt die Maske an und zeigt sie sofort. Originale bleiben unverändert.
      </p>
      {masks.length > 0 && (
        <div className="space-y-1.5">
          {masks.map((mask) => (
            <div
              key={mask.id}
              className={cn(
                'rounded-md border px-2 py-1.5',
                mask.id === selected?.id ? 'border-brass/70 bg-white/5' : 'border-white/10'
              )}
            >
              <div className="flex items-center gap-1">
                <button className="min-w-0 flex-1 text-left text-[12px]" onClick={() => props.onSelect(mask.id)}>
                  {renaming === mask.id ? (
                    <input
                      autoFocus
                      className="w-full rounded bg-black/30 px-1 py-0.5 text-[12px]"
                      defaultValue={mask.name}
                      onBlur={(event) => {
                        updateMask(mask.id, { name: event.target.value.trim() || mask.name }, false)
                        setRenaming(null)
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
                      }}
                    />
                  ) : (
                    <span className={mask.visible ? 'text-ink' : 'text-faint'}>{mask.name}</span>
                  )}
                </button>
                <button
                  className="px-1 text-[11px] text-ink-soft"
                  onClick={() => updateMask(mask.id, { overlay: !mask.overlay }, false)}
                  title="Maske ein- oder ausblenden"
                >
                  {mask.overlay ? 'An' : 'Aus'}
                </button>
                <button
                  className="px-1 text-[11px] text-ink-soft"
                  onClick={() => updateMask(mask.id, { visible: !mask.visible }, false)}
                >
                  {mask.visible ? 'Sichtbar' : 'Weg'}
                </button>
              </div>
              <div className="mt-1 flex gap-2 text-[11px] text-faint">
                <button onClick={() => setRenaming(mask.id)}>Umbenennen</button>
                <button
                  onClick={() => {
                    const next = masks.filter((item) => item.id !== mask.id)
                    props.onChange(next, false)
                    if (props.selectedId === mask.id) props.onSelect(next[0]?.id ?? null)
                  }}
                >
                  Löschen
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {selected && (
        <div className="space-y-3 rounded-md bg-black/20 p-2">
          <div className="text-[12px] text-ink">{selected.name} anpassen</div>
          <div
            onPointerDown={() => props.onScrub(true)}
            onPointerUp={() => props.onScrub(false)}
            onPointerCancel={() => props.onScrub(false)}
          >
            <div className="mb-1.5 flex items-baseline justify-between text-[12px]">
              <span>Weiche Kante</span>
              <span className="text-ink-soft">{selected.feather}</span>
            </div>
            <Slider
              min={0}
              max={100}
              step={1}
              value={[selected.feather]}
              aria-label="Weiche Kante"
              onValueChange={([next]) => updateMask(selected.id, { feather: next }, true)}
              onValueCommit={() => props.onScrub(false)}
            />
          </div>
          {selected.kind === 'brush' && (
            <div className="space-y-2">
              <div className="flex gap-1">
                <Button
                  size="sm"
                  variant={props.brushMode === 'add' ? 'default' : 'quiet'}
                  onClick={() => props.onBrushMode('add')}
                >
                  Malen
                </Button>
                <Button
                  size="sm"
                  variant={props.brushMode === 'erase' ? 'default' : 'quiet'}
                  onClick={() => props.onBrushMode('erase')}
                >
                  Radieren
                </Button>
              </div>
              <div>
                <div className="mb-1.5 flex items-baseline justify-between text-[12px]">
                  <span>Pinselgröße</span>
                  <span className="text-ink-soft">{Math.round(props.brushRadius * 100)}</span>
                </div>
                <Slider
                  min={1}
                  max={20}
                  step={1}
                  value={[Math.round(props.brushRadius * 100)]}
                  aria-label="Pinselgröße"
                  onValueChange={([next]) => props.onBrushRadius(next / 100)}
                />
              </div>
              <p className="text-[11px] text-faint">Auf dem Foto ziehen. Radieren nimmt die Maske zurück.</p>
            </div>
          )}
          {MASK_FIELDS.map((field) => {
            const value = selected.adjustments[field.key]
            return (
              <div
                key={field.key}
                onPointerDown={() => props.onScrub(true)}
                onPointerUp={() => props.onScrub(false)}
                onPointerCancel={() => props.onScrub(false)}
              >
                <div
                  className="mb-1.5 flex items-baseline justify-between text-[12px]"
                  onDoubleClick={() =>
                    updateMask(
                      selected.id,
                      { adjustments: { ...selected.adjustments, [field.key]: NEUTRAL_MASK_ADJUSTMENTS[field.key] } },
                      false
                    )
                  }
                >
                  <span>{field.label}</span>
                  <span className={Math.abs(value) > field.step / 2 ? 'text-brass' : 'text-ink-soft'}>
                    {formatEdit(field.key === 'exposure' ? 'exposure' : 'mask', value)}
                  </span>
                </div>
                <Slider
                  min={field.min}
                  max={field.max}
                  step={field.step}
                  value={[value]}
                  aria-label={field.label}
                  onValueChange={([next]) =>
                    updateMask(selected.id, { adjustments: { ...selected.adjustments, [field.key]: next } }, true)
                  }
                  onValueCommit={() => props.onScrub(false)}
                />
              </div>
            )
          })}
          <button
            className="text-[11px] text-faint"
            onClick={() =>
              updateMask(selected.id, { adjustments: { ...NEUTRAL_MASK_ADJUSTMENTS } }, false)
            }
          >
            Maskenregler zurücksetzen
          </button>
        </div>
      )}
    </section>
  )
}
