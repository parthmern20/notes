"use client"

import { toast } from "sonner"
import { errorMessage } from "@/lib/client/api"
import { readStorage } from "@/lib/client/hooks"
import type { NoteDTO, SkillDTO } from "@/lib/types"
import { downloadBlob, plural, safeFilename } from "@/lib/utils"
import type { ExportResult } from "./pdf-export"
import { PDF_OPTIONS_KEY, pdfOptionsOf } from "./pdf-options"

/** Says what a PDF couldn't include, if anything. */
export function warnAboutExport(result: ExportResult) {
  const notes: string[] = []
  if (result.missingImages) {
    const one = result.missingImages === 1
    notes.push(`${plural(result.missingImages, "image")} couldn't be loaded (the site doesn't allow it), so ${one ? "it's" : "they're"} listed as ${one ? "a link" : "links"}.`)
  }
  if (result.missingCharacters.length) {
    notes.push(`Some characters (${result.missingCharacters.slice(0, 6).join(" ")}) aren't in the PDF's fonts and show as boxes.`)
  }
  if (notes.length) toast.warning("Some content couldn't be included", { description: notes.join(" "), duration: 12_000 })
}

/** Exports one note (or index tracker) as a PDF, using the options last chosen in the export dialog. */
export async function downloadNotePdf(note: NoteDTO, skill: SkillDTO | undefined, lesson: number | null) {
  const id = toast.loading("Preparing PDF…")
  try {
    const { exportPdf } = await import("./pdf-export")
    const result = await exportPdf({
      scope: "note",
      title: note.title,
      skill: skill ?? null,
      lessons: [{ note, number: lesson }],
      options: pdfOptionsOf(readStorage(PDF_OPTIONS_KEY, null)),
    })
    downloadBlob(`${safeFilename(note.title)}.pdf`, result.blob)
    toast.success("PDF downloaded", { id, description: plural(result.pages, "page") })
    warnAboutExport(result)
  } catch (err) {
    toast.error(`Couldn't create the PDF. ${errorMessage(err)}`, { id })
  }
}
