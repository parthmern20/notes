import type { Metadata } from "next"
// PDF.js viewer styles (themed in globals.css). Imported here rather than in the client reader
// component: from there, Turbopack's dev server got stuck reloading the page.
import "pdfjs-dist/web/pdf_viewer.css"
import { PdfView } from "@/components/views/pdf-view"

export const metadata: Metadata = { title: "PDF reader" }

export default function PdfPage() {
  return <PdfView />
}
