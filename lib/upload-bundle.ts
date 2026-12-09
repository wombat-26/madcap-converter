/**
 * Upload of a dropped Flare project as one compressed bundle.
 *
 * Hosted functions (Netlify: about 4.5 MB per request) cannot take a whole
 * project with its pictures. The converter only needs the text files and, for
 * each picture, its size. So the bundle holds the text files and a small stub
 * per media file: a PNG header with the picture's width and height (read by the
 * converter for image sizes) and a marker. The server converts and copies the
 * stubs like real files; the browser then puts the real files back into the
 * result ZIP.
 */
import JSZip from 'jszip'

/** Files the converter reads as text (sent as they are). */
const TEXT_RX = /\.(htm|html|xhtml|flsnp|flvar|fltoc|flglo|flcts|flprj|fltar|flpgl|flimgmap|css|xml|svg|txt|js|docx)$/i
const BITMAP_RX = /\.(png|jpe?g|gif|bmp|webp)$/i
const MARKER = 'FLARE-STUB:'
/** Above this a text file is sent as stub too (SVG with embedded pictures …). */
const MAX_TEXT_BYTES = 2 * 1024 * 1024
/** Netlify: 6 MB per request, binary bodies are Base64-encoded (≈ 4.5 MB). */
export const MAX_BUNDLE_BYTES = 4_200_000

export interface UploadBundle {
  bundle: Blob
  /** stub id → original file */
  stubs: Map<string, File>
  textFiles: number
  mediaFiles: number
}

async function bitmapSize(file: File): Promise<{ width: number; height: number } | null> {
  try {
    const bmp = await createImageBitmap(file)
    const size = { width: bmp.width, height: bmp.height }
    bmp.close()
    return size
  } catch {
    return null
  }
}

function stubBytes(id: string, size: { width: number; height: number } | null): Uint8Array {
  const marker = new TextEncoder().encode(`\n${MARKER}${id}\n`)
  if (!size) return marker
  // PNG signature + IHDR length/type + width + height: enough for the converter's size sniffing
  const head = new Uint8Array(24)
  head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(head.buffer)
  view.setUint32(16, size.width)
  view.setUint32(20, size.height)
  const out = new Uint8Array(head.length + marker.length)
  out.set(head)
  out.set(marker, head.length)
  return out
}

/** Folders the server ignores anyway (Flare output, analyzer caches, backups, VCS). */
const SKIP_DIR_RX = /(^|\/)(output|targetoutput|temporary|automerge|backup|analyzer|filesync|\.git|\.svn|node_modules|__macosx)(\/|$)/i

/** Leaves out what the converter never reads, so the bundle stays small. */
export function uploadableFiles(files: File[], paths: string[]): { files: File[]; paths: string[]; skipped: number } {
  const out = { files: [] as File[], paths: [] as string[], skipped: 0 }
  files.forEach((f, i) => {
    const p = paths[i] || f.name
    if (SKIP_DIR_RX.test(p) || /(^|\/)(\.DS_Store|Thumbs\.db)$/i.test(p)) out.skipped++
    else {
      out.files.push(f)
      out.paths.push(p)
    }
  })
  return out
}

export async function buildUploadBundle(allFiles: File[], allPaths: string[]): Promise<UploadBundle> {
  const { files, paths } = uploadableFiles(allFiles, allPaths)
  const zip = new JSZip()
  const stubs = new Map<string, File>()
  let textFiles = 0
  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    const path = (paths[i] || file.name).replace(/^\/+/, '')
    if (TEXT_RX.test(path) && file.size <= MAX_TEXT_BYTES) {
      zip.file(path, file)
      textFiles++
      continue
    }
    const id = `S${stubs.size}`
    stubs.set(id, file)
    zip.file(path, stubBytes(id, BITMAP_RX.test(path) ? await bitmapSize(file) : null))
  }
  const bundle = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  return { bundle, stubs, textFiles, mediaFiles: stubs.size }
}

/** Replaces the stubs in the converter's result ZIP with the original files. */
export async function restoreMedia(result: Blob, stubs: Map<string, File>): Promise<{ zip: Blob; restored: number }> {
  if (!stubs.size) return { zip: result, restored: 0 }
  const zip = await JSZip.loadAsync(result)
  let restored = 0
  const entries = Object.values(zip.files).filter((f) => !f.dir)
  for (const entry of entries) {
    const size = (entry as any)._data?.uncompressedSize
    if (typeof size === 'number' && size > 256) continue
    const bytes = await entry.async('uint8array')
    if (bytes.length > 256) continue
    const text = new TextDecoder('latin1').decode(bytes)
    const m = text.match(new RegExp(`${MARKER}(S\\d+)`))
    const original = m && stubs.get(m[1])
    if (!original) continue
    zip.file(entry.name, original)
    restored++
  }
  // pictures are compressed already
  return { zip: await zip.generateAsync({ type: 'blob', compression: 'STORE' }), restored }
}

/**
 * Condition analysis needs only the condition attributes: one empty element per
 * attribute keeps the counts and the request small.
 */
export async function conditionExtract(file: File): Promise<string> {
  const text = await file.text()
  const attrs = text.match(/(?:MadCap:conditions|data-mc-conditions)\s*=\s*("[^"]*"|'[^']*')/gi) || []
  return `<html><body>${attrs.map((a) => `<span ${a}></span>`).join('')}</body></html>`
}
