import { writeFile } from 'node:fs/promises'
import type { PhotoRecord } from '../../shared/types'

const LABELS: Record<string, string> = {
  rot: 'Red',
  gelb: 'Yellow',
  gruen: 'Green',
  blau: 'Blue',
  lila: 'Purple'
}

/** Schreibt Bewertung neben das Original. Die Bilddatei selbst bleibt unverändert. */
export async function writeSidecar(photo: PhotoRecord): Promise<void> {
  const keywords = (photo.keywords ?? []).map((word) => `<rdf:li>${escapeXml(word)}</rdf:li>`).join('')
  const xml = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmp:Rating="${photo.rating ?? 0}"
    xmp:Label="${photo.color ? LABELS[photo.color] ?? '' : ''}">
   <dc:subject><rdf:Bag>${keywords}</rdf:Bag></dc:subject>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
`
  await writeFile(`${photo.sourcePath}.xmp`, xml, 'utf8')
}

function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
