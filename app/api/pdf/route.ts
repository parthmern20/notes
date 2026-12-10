import { json, readJson, route, toObjectId } from "@/lib/server/http"
import { deletePdf, getCurrentPdf, pdfDTO, updatePdfProgress } from "@/lib/server/pdf"
import { pdfProgressSchema } from "@/lib/server/validators"

/** Your PDF, or null when you haven't uploaded one. Each account keeps its own. */
export const GET = route(async (_req, _ctx, user) => {
  const pdf = await getCurrentPdf(user.id)
  return json(pdf ? pdfDTO(pdf) : null)
})

/** Saves reading progress. Carries the PDF id so a stale tab can't write onto a replacement. */
export const PATCH = route(async (req, _ctx, user) => {
  const { id, ...progress } = await readJson(req, pdfProgressSchema)
  return json(await updatePdfProgress(user.id, toObjectId(id), progress))
})

export const DELETE = route(async (_req, _ctx, user) => {
  await deletePdf(user.id)
  return json({ deleted: true })
})
