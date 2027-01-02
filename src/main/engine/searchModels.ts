import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { modelsDirectory } from './segment'

export interface SearchModel {
  file: string
  url: string
  sha256: string
  label: string
}

export const SEARCH_MODELS: SearchModel[] = [
  {
    file: 'clip-vision.onnx',
    url: 'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/onnx/vision_model_int8.onnx',
    sha256: '0ab0c1b3ace708e539633af1744d5a95247fe4e14d3e08ff197ef82a6cb9bd93',
    label: 'Bildsuche'
  },
  {
    file: 'clip-text.onnx',
    url: 'https://huggingface.co/sentence-transformers/clip-ViT-B-32-multilingual-v1/resolve/main/onnx/model_quint8_avx2.onnx',
    sha256: 'fbc8fbeaa5237d96bd1bf430057c70d34de8334a463e933a5faa305f6caeed9c',
    label: 'Wortsuche'
  },
  {
    file: 'clip-vocab.txt',
    url: 'https://huggingface.co/taitolabs/usva-clip-text/resolve/main/vocab.txt',
    sha256: 'fe0fda7c425b48c516fc8f160d594c8022a0808447475c1a7c6d6479763f310c',
    label: 'Wortliste'
  },
  {
    file: 'face-rfb-320.onnx',
    url: 'https://huggingface.co/onnxmodelzoo/version-RFB-320/resolve/main/version-RFB-320.onnx',
    sha256: '34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017',
    label: 'Gesichter'
  },
  {
    file: 'ocr-det.onnx',
    url: 'https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_det_infer.onnx',
    sha256: 'd2a7720d45a54257208b1e13e36a8479894cb74155a5efe29462512d42f49da9',
    label: 'Texterkennung'
  },
  {
    file: 'ocr-rec.onnx',
    url: 'https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_rec_infer.onnx',
    sha256: '48fc40f24f6d2a207a2b1091d3437eb3cc3eb6b676dc3ef9c37384005483683b',
    label: 'Schriftlesen'
  },
  {
    file: 'ocr-keys.txt',
    url: 'https://raw.githubusercontent.com/RapidAI/RapidOcrOnnx/main/models/ppocr_keys_v1.txt',
    sha256: '28b2362ad4ab2dc38769aa72feb535e3a9ddb3fd2a7585a05920e6393b1dc7f7',
    label: 'Schriftzeichen'
  }
]

export async function ensureSearchModels(onProgress?: (label: string) => void): Promise<string> {
  const dir = modelsDirectory()
  await mkdir(dir, { recursive: true })
  for (const model of SEARCH_MODELS) {
    const target = join(dir, model.file)
    if (existsSync(target)) continue
    onProgress?.(`${model.label} wird geladen`)
    const response = await fetch(model.url)
    if (!response.ok) throw new Error(`${model.label} konnte nicht geladen werden`)
    const buffer = Buffer.from(await response.arrayBuffer())
    const hash = createHash('sha256').update(buffer).digest('hex')
    if (hash !== model.sha256) throw new Error(`${model.label} ist beschädigt`)
    await writeFile(target, buffer)
  }
  return dir
}
