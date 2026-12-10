// PDF export, end to end, in the browser: load the notes, their images and the fonts they need,
// lay the pages out with pdfmake and hand back the file. Loaded on demand — pdfmake is large.
import { apiFetch } from "@/lib/client/api"
import type { NoteDTO, NoteResponse } from "@/lib/types"
import { buildPdf, type PdfSource } from "./pdf-document"
import { createShaper, loadFonts } from "./pdf-fonts"
import { imageSourcesOf, loadImages } from "./pdf-images"

export type ExportStage = { stage: "notes" | "images"; done: number; total: number } | { stage: "fonts" | "layout" }

export interface ExportResult {
  blob: Blob
  pages: number
  /** Images that couldn't be loaded; the PDF lists them as links. */
  missingImages: number
  /** Characters no bundled font can draw (e.g. Devanagari or CJK). */
  missingCharacters: string[]
}

type PdfMake = typeof import("pdfmake/build/pdfmake")

let pdfMakeRequest: Promise<PdfMake> | null = null

function loadPdfMake(): Promise<PdfMake> {
  pdfMakeRequest ??= import("pdfmake/build/pdfmake")
    .then((mod) => {
      const pdfMake = ((mod as unknown as { default?: PdfMake }).default ?? mod) as PdfMake
      // Fonts and images are handed over as bytes; pdfmake never needs to fetch anything itself.
      pdfMake.setUrlAccessPolicy(() => false)
      return pdfMake
    })
    .catch((err) => {
      pdfMakeRequest = null
      throw err
    })
  return pdfMakeRequest
}

/** Full notes (content, flashcards, checklists) in the order given, 4 requests at a time. */
export async function fetchNotes(
  ids: string[],
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<NoteDTO[]> {
  const out: NoteDTO[] = new Array(ids.length)
  let next = 0
  let done = 0
  const worker = async () => {
    while (next < ids.length) {
      const i = next++
      signal?.throwIfAborted()
      out[i] = (await apiFetch<NoteResponse>(`/api/notes/${ids[i]}`, { signal })).note
      onProgress?.(++done, ids.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker))
  return out
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))

export async function exportPdf(
  source: PdfSource,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (stage: ExportStage) => void } = {},
): Promise<ExportResult> {
  const pdfMake = loadPdfMake() // starts downloading while images load
  pdfMake.catch(() => {}) // awaited below; don't report it as unhandled if images fail first
  const sources = source.lessons.flatMap((l) => (l.note.kind === "tracker" ? [] : imageSourcesOf(l.note.content)))
  const [shaper, images] = await Promise.all([
    createShaper(),
    loadImages(sources, { signal, onProgress: (done, total) => onProgress?.({ stage: "images", done, total }) }),
  ])
  signal?.throwIfAborted()

  const built = buildPdf(source, shaper, images)
  onProgress?.({ stage: "fonts" })
  const [fonts, maker] = await Promise.all([loadFonts(shaper), pdfMake])
  signal?.throwIfAborted()

  onProgress?.({ stage: "layout" })
  await nextFrame() // let the progress message paint: laying out pages blocks the page for a moment
  maker.setFonts(fonts)
  const blob = await maker.createPdf(built.definition).getBlob()
  return { blob, pages: built.pageCount(), missingImages: built.missingImages, missingCharacters: [...shaper.missing] }
}
