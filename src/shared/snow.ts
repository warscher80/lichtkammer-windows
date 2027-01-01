export interface SnowAdjust {
  snowShare: number
  temperature: number
  tint: number
  exposure: number
}

/** Erkennt Schnee: hell, wenig Farbe, oft leicht blau. Liefert Korrekturwerte für die Regler. */
export function suggestSnowEdits(rgb: Buffer, width: number, height: number): SnowAdjust {
  let snow = 0
  let sumR = 0
  let sumG = 0
  let sumB = 0
  let sumY = 0
  let clipped = 0
  const total = width * height
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i] / 255
    const g = rgb[i + 1] / 255
    const b = rgb[i + 2] / 255
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const sat = max > 0.02 ? (max - min) / max : 0
    if (y > 0.62 && sat < 0.22) {
      snow += 1
      sumR += r
      sumG += g
      sumB += b
      sumY += y
      if (y > 0.97) clipped += 1
    }
  }
  const share = total > 0 ? snow / total : 0
  if (snow < 20 || share < 0.12) return { snowShare: share, temperature: 0, tint: 0, exposure: 0 }
  const meanR = sumR / snow
  const meanG = sumG / snow
  const meanB = sumB / snow
  const meanY = sumY / snow
  // Blau/Grau: mehr Wärme, und Tint gegen Grün oder Magenta.
  const temperature = Math.round(clamp((meanB - meanR) * 180, -40, 55))
  const tint = Math.round(clamp((meanG - (meanR + meanB) / 2) * -160, -30, 30))
  const room = clipped / snow > 0.08 ? 0.15 : 0.85
  const exposure = Math.round(clamp((0.9 - meanY) * 1.6, 0, room) * 20) / 20
  return { snowShare: share, temperature, tint, exposure }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
