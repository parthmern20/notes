import { json, readJson, route } from "@/lib/server/http"
import { startPdfUpload } from "@/lib/server/pdf"
import { pdfUploadSchema } from "@/lib/server/validators"

/** Starts an upload; the file then arrives part by part (see ./[id]/parts/[part]). */
export const POST = route(async (req, _ctx, user) => {
  const { name, size } = await readJson(req, pdfUploadSchema)
  return json(await startPdfUpload(user.id, name, size), { status: 201 })
})
