import type { PdfOptions } from "./pdf-document"

export type { PaperSize, PdfOptions } from "./pdf-document"

/** Remembered per browser, shared by skill and single-note exports. */
export const PDF_OPTIONS_KEY = "mnemo:pdf-options"

export const DEFAULT_PDF_OPTIONS: PdfOptions = {
  cover: true,
  takeaways: true,
  flashcards: true,
  newPage: true,
  paper: "A4",
}

/** Stored options from an older version may lack newer fields. */
export const pdfOptionsOf = (stored: Partial<PdfOptions> | null | undefined): PdfOptions => ({ ...DEFAULT_PDF_OPTIONS, ...stored })
