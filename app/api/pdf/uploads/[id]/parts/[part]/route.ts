import { PDF_PART_BYTES } from "@/lib/pdf"
import { HttpError, json, readBytes, route, toObjectId } from "@/lib/server/http"
import { writePdfPart } from "@/lib/server/pdf"

type PartContext = { params: Promise<{ id: string; part: string }> }

/** One part of an upload, sent as raw bytes (application/octet-stream). Safe to retry. */
export const PUT = route<PartContext>(async (req, { params }, user) => {
  const { id, part } = await params
  if (!/^\d{1,4}$/.test(part)) throw new HttpError(400, "Invalid part number")
  const uploadId = toObjectId(id)
  const bytes = await readBytes(req, PDF_PART_BYTES)
  await writePdfPart(user.id, uploadId, Number(part), bytes)
  return json({ received: bytes.byteLength })
})
