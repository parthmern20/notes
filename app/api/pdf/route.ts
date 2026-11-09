import { json, readJson, route, toObjectId } from "@/lib/server/http"
import { deletePdf, getCurrentPdf, pdfDTO, updatePdfProgress } from "@/lib/server/pdf"
import { pdfProgressSchema } from "@/lib/server/validators"

/** The PDF in the app, or null when none has been uploaded. */
export const GET = route(async () => {
  const pdf = await getCurrentPdf()
  return json(pdf ? pdfDTO(pdf) : null)
})

/** Saves reading progress. Carries the PDF id so a stale tab can't write onto a replacement. */
export const PATCH = route(async (req) => {
  const { id, ...progress } = await readJson(req, pdfProgressSchema)
  return json(await updatePdfProgress(toObjectId(id), progress))
})

export const DELETE = route(async () => {
  await deletePdf()
  return json({ deleted: true })
})
