export interface ShotMeta {
  camera?: string
  lens?: string
  iso?: number | null
}

/** Liest Kamera, Objektiv und ISO aus dem EXIF-Kopf. Originale werden nur gelesen. */
export function readShotMeta(file: Buffer): ShotMeta {
  const start = file.indexOf(Buffer.from('Exif\0\0'))
  if (start < 0 || start + 14 >= file.length) return {}
  const tiff = start + 6
  const little = file.toString('ascii', tiff, tiff + 2) === 'II'
  const u16 = (offset: number): number => (little ? file.readUInt16LE(offset) : file.readUInt16BE(offset))
  const u32 = (offset: number): number => (little ? file.readUInt32LE(offset) : file.readUInt32BE(offset))
  if (tiff + 8 > file.length) return {}
  const ifd = tiff + u32(tiff + 4)
  const meta: ShotMeta = {}
  const readIfd = (offset: number): void => {
    if (offset + 2 > file.length) return
    const count = u16(offset)
    for (let i = 0; i < count; i += 1) {
      const entry = offset + 2 + i * 12
      if (entry + 12 > file.length) return
      const tag = u16(entry)
      const type = u16(entry + 2)
      const length = u32(entry + 4)
      const valueOffset = length > 4 || type === 2 ? tiff + u32(entry + 8) : entry + 8
      if (tag === 0x8769) readIfd(tiff + u32(entry + 8))
      if (tag === 0x0110) meta.camera = ascii(file, valueOffset, length)
      if (tag === 0x8827 && type === 3) meta.iso = u16(entry + 8)
      if (tag === 0xa434) meta.lens = ascii(file, valueOffset, length)
    }
  }
  try {
    readIfd(ifd)
  } catch {
    return meta
  }
  return meta
}

function ascii(file: Buffer, offset: number, length: number): string | undefined {
  if (offset < 0 || offset >= file.length) return undefined
  const end = Math.min(file.length, offset + Math.max(0, length))
  const text = file.toString('utf8', offset, end).replace(/\0/g, '').trim()
  return text || undefined
}
