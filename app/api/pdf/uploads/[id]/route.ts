import { json, route, toObjectId, type IdContext } from "@/lib/server/http"
import { cancelPdfUpload, completePdfUpload } from "@/lib/server/pdf"

/** Finishes an upload once every part has arrived: the new PDF replaces the old one. */
export const POST = route<IdContext>(async (_req, { params }, user) => {
  const { id } = await params
  return json(await completePdfUpload(user.id, toObjectId(id)))
})

export const DELETE = route<IdContext>(async (_req, { params }, user) => {
  const { id } = await params
  await cancelPdfUpload(user.id, toObjectId(id))
  return json({ cancelled: true })
})
