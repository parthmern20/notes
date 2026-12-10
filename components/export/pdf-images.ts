// Images for PDF export. PDFs take JPEG and PNG, so everything else (WebP, GIF, SVG…) is redrawn
// to PNG, and very large pictures are scaled down to keep the file small. Images on other sites
// load only if that site allows it (CORS); the ones that don't are listed in the PDF as links.
import type { DocNode } from "@/lib/doc"
import { walk } from "@/lib/doc"

export interface PdfImage {
  data: Uint8Array
  /** Pixel size, upright. */
  width: number
  height: number
}

/** Longest side kept, in pixels — plenty for a page, even printed. */
const MAX_SIDE = 2000

export function imageSourcesOf(doc: DocNode): string[] {
  const out: string[] = []
  walk(doc, (node) => {
    const src = node.type === "image" ? safeImageSrc(node.attrs?.src) : undefined
    if (src) out.push(src)
  })
  return out
}

/** The same rule the reader uses: http(s) links or inline raster/SVG data. */
export function safeImageSrc(value: unknown): string | undefined {
  const src = typeof value === "string" ? value.trim() : ""
  return /^https?:\/\//i.test(src) || /^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,/i.test(src) ? src : undefined
}

const isPng = (b: Uint8Array) => b.length > 29 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
// PDFs embed 8-bit, non-interlaced PNGs as they are; anything else is redrawn.
const isSimplePng = (b: Uint8Array) => isPng(b) && b[24] === 8 && b[28] === 0

async function decode(blob: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (blob.type !== "image/svg+xml") {
    try {
      const bitmap = await createImageBitmap(blob)
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
    } catch {
      // Fall through to <img>, which also handles SVG.
    }
  }
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.decoding = "async"
    img.src = url
    await img.decode()
    // SVGs without a size report 0 (or 300×150); give them a sensible default.
    const width = img.naturalWidth || 800
    const height = img.naturalHeight || Math.round(width * 0.6)
    return { source: img, width, height, close: () => URL.revokeObjectURL(url) }
  } catch (err) {
    URL.revokeObjectURL(url)
    throw err
  }
}

async function redraw(source: CanvasImageSource, width: number, height: number, jpeg: boolean): Promise<Uint8Array> {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("Canvas unavailable")
  if (jpeg) {
    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, width, height)
  }
  ctx.drawImage(source, 0, 0, width, height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, jpeg ? "image/jpeg" : "image/png", 0.9))
  if (!blob) throw new Error("Couldn't encode image")
  return new Uint8Array(await blob.arrayBuffer())
}

async function loadImage(src: string, signal?: AbortSignal): Promise<PdfImage> {
  const res = await fetch(src, { mode: "cors", credentials: "omit", signal })
  if (!res.ok) throw new Error(`Image request failed (${res.status})`)
  const blob = await res.blob()
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const image = await decode(blob)
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height))
    const width = Math.max(1, Math.round(image.width * scale))
    const height = Math.max(1, Math.round(image.height * scale))
    if (scale === 1 && (isJpeg(bytes) || isSimplePng(bytes))) return { data: bytes, width, height }
    return { data: await redraw(image.source, width, height, isJpeg(bytes)), width, height }
  } finally {
    image.close()
  }
}

/** Loads every image (4 at a time). Images that can't be loaded map to `null`. */
export async function loadImages(
  sources: string[],
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<Map<string, PdfImage | null>> {
  const unique = [...new Set(sources)]
  const out = new Map<string, PdfImage | null>()
  let next = 0
  let done = 0
  const worker = async () => {
    while (next < unique.length) {
      const src = unique[next++]
      signal?.throwIfAborted()
      try {
        out.set(src, await loadImage(src, signal))
      } catch (err) {
        if (signal?.aborted) throw err
        out.set(src, null)
      }
      onProgress?.(++done, unique.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, unique.length) }, worker))
  return out
}
