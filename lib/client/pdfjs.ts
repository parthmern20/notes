"use client"

type PdfJs = typeof import("pdfjs-dist")
type PdfJsViewer = typeof import("pdfjs-dist/web/pdf_viewer.mjs")

let loading: Promise<{ pdfjs: PdfJs; viewer: PdfJsViewer }> | null = null

/** PDF.js is large and browser-only, so it loads the first time the reader opens. */
export function loadPdfJs() {
  loading ??= (async () => {
    const pdfjs = await import("pdfjs-dist")
    // Served from public/pdfjs (copied by scripts/copy-pdfjs.mjs), so the versions always match.
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs"
    // Pages render off the main thread where the browser supports it.
    pdfjs.GlobalWorkerOptions.rendererSrc = "/pdfjs/pdf.renderer.min.mjs"
    // The viewer components read `globalThis.pdfjsLib`, which pdf.mjs sets, so they load second.
    const viewer = await import("pdfjs-dist/web/pdf_viewer.mjs")
    return { pdfjs, viewer }
  })().catch((err) => {
    loading = null
    throw err
  })
  return loading
}

/** Fonts, character maps and decoders some PDFs need. */
export const PDFJS_ASSETS = {
  cMapUrl: "/pdfjs/cmaps/",
  standardFontDataUrl: "/pdfjs/standard_fonts/",
  wasmUrl: "/pdfjs/wasm/",
  iccUrl: "/pdfjs/iccs/",
}

export const PDFJS_IMAGES = "/pdfjs/images/"
