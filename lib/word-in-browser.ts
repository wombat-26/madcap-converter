/**
 * Word documents are turned into HTML in the browser (mammoth), so that only
 * text goes to the server: hosted functions take only a few MB per request,
 * and Word files with pictures are often larger. The pictures become files
 * in images/ next to the topic and stay in the browser (lib/upload-bundle.ts).
 */

export const WORD_RX = /\.docx$/i

const STYLE_MAP = [
  "p[style-name='Code'] => pre:separator('\\n')",
  "r[style-name='Code Char'] => code",
  "p[style-name='Quote'] => blockquote:fresh",
]

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/**
 * One .docx → `<dir><name>.htm` plus `<dir>images/<name>-N.<ext>` for its pictures.
 * `dir` is the folder of the Word file inside the upload ('' or 'Folder/').
 */
export async function wordToTopicFiles(file: File, dir = ''): Promise<{ files: File[]; paths: string[]; warnings: string[] }> {
  const mod: any = await import('mammoth')
  const mammoth = mod.default ?? mod
  const base = file.name.replace(WORD_RX, '')
  const safe = base.replace(/[^\p{L}\p{N}_-]+/gu, '-') || 'document'
  const files: File[] = []
  const paths: string[] = []
  let n = 0
  const arrayBuffer = await file.arrayBuffer()
  const result = await mammoth.convertToHtml(
    // the browser build reads arrayBuffer; buffer only for tests in Node
    typeof window === 'undefined' ? { buffer: (globalThis as any).Buffer.from(arrayBuffer) } : { arrayBuffer },
    {
      styleMap: STYLE_MAP,
      convertImage: mammoth.images.imgElement(async (image: any) => {
        const ext = String(image.contentType || 'image/png').split('/')[1].replace('jpeg', 'jpg').replace(/\+.*$/, '')
        const name = `${safe}-${++n}.${ext}`
        const bytes = base64ToBytes(await image.read('base64'))
        files.push(new File([bytes as BlobPart], name, { type: image.contentType || 'image/png' }))
        paths.push(`${dir}images/${name}`)
        return { src: `images/${name}` }
      }),
    },
  )
  const html = `<html><head><title>${escapeHtml(base)}</title></head><body>${result.value}</body></html>`
  files.unshift(new File([html], `${base}.htm`, { type: 'text/html' }))
  paths.unshift(`${dir}${base}.htm`)
  return { files, paths, warnings: (result.messages || []).map((m: any) => m.message) }
}

/** Replaces every .docx in an upload by its HTML topic and pictures. */
export async function expandWordFiles(files: File[], paths: string[]): Promise<{ files: File[]; paths: string[]; converted: number }> {
  const outFiles: File[] = []
  const outPaths: string[] = []
  let converted = 0
  for (let i = 0; i < files.length; i++) {
    const path = paths[i] || files[i].name
    if (!WORD_RX.test(path) || /(^|\/)~\$/.test(path)) {
      outFiles.push(files[i])
      outPaths.push(path)
      continue
    }
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
    const res = await wordToTopicFiles(files[i], dir)
    outFiles.push(...res.files)
    outPaths.push(...res.paths)
    converted++
  }
  return { files: outFiles, paths: outPaths, converted }
}
