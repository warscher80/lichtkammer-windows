import { useEffect, useRef, useState, type ReactNode } from 'react'

interface VirtualGridProps<T> {
  items: T[]
  minTile: number
  rowHeight: number
  render: (item: T) => ReactNode
  keyOf: (item: T) => string
}

export function VirtualGrid<T>(props: VirtualGridProps<T>) {
  const ref = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState(0)
  const [size, setSize] = useState({ width: 800, height: 600 })

  useEffect(() => {
    const node = ref.current
    if (!node) return
    const update = (): void => setSize({ width: node.clientWidth, height: node.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const columns = Math.max(1, Math.floor(size.width / props.minTile))
  const rows = Math.ceil(props.items.length / columns)
  const startRow = Math.max(0, Math.floor(scroll / props.rowHeight) - 2)
  const endRow = Math.min(rows, Math.ceil((scroll + size.height) / props.rowHeight) + 2)
  const visible = props.items.slice(startRow * columns, endRow * columns)

  return (
    <div
      ref={ref}
      data-library-scroll
      className="min-h-0 flex-1 overflow-auto"
      onScroll={(event) => setScroll(event.currentTarget.scrollTop)}
    >
      <div style={{ height: rows * props.rowHeight, position: 'relative' }}>
        <div
          className="grid gap-3"
          style={{
            position: 'absolute',
            top: startRow * props.rowHeight,
            left: 0,
            right: 0,
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`
          }}
        >
          {visible.map((item) => (
            <div key={props.keyOf(item)}>{props.render(item)}</div>
          ))}
        </div>
      </div>
    </div>
  )
}
