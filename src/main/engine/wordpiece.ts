/** Einfacher WordPiece-Tokenizer für das mehrsprachige CLIP-Textmodell. */
export function tokenize(text: string, vocab: Map<string, number>, maxLength = 32): number[] {
  const unk = vocab.get('[UNK]') ?? 100
  const ids = [vocab.get('[CLS]') ?? 101]
  for (const raw of text.trim().split(/\s+/).filter(Boolean)) {
    const word = vocab.has(raw) ? raw : vocab.has(raw.toLowerCase()) ? raw.toLowerCase() : raw
    if (vocab.has(word)) {
      ids.push(vocab.get(word) as number)
      continue
    }
    let start = 0
    const parts: number[] = []
    let ok = true
    while (start < word.length) {
      let end = word.length
      let found: string | null = null
      while (start < end) {
        const piece = (start === 0 ? '' : '##') + word.slice(start, end)
        if (vocab.has(piece)) {
          found = piece
          break
        }
        end -= 1
      }
      if (!found) {
        ok = false
        break
      }
      parts.push(vocab.get(found) as number)
      start = end
    }
    if (ok) ids.push(...parts)
    else ids.push(unk)
    if (ids.length >= maxLength - 1) break
  }
  ids.push(vocab.get('[SEP]') ?? 102)
  return ids.slice(0, maxLength)
}

export function loadVocab(text: string): Map<string, number> {
  const vocab = new Map<string, number>()
  text.split(/\r?\n/).forEach((line, index) => {
    if (line) vocab.set(line, index)
  })
  return vocab
}
