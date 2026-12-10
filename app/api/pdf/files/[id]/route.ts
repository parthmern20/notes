import { contentDisposition, HttpError, parseRange, route, toObjectId, type IdContext } from "@/lib/server/http"
import { getPdf, openPdfStream, PDF_GONE } from "@/lib/server/pdf"

/**
 * The PDF's bytes. Supports `Range` requests, which the reader uses to load only the parts it needs;
 * `?download=1` asks the browser to save the file instead of showing it.
 */
export const GET = route<IdContext>(async (req, { params }, user) => {
  const { id } = await params
  const file = await getPdf(user.id, toObjectId(id))
  if (!file) throw new HttpError(404, PDF_GONE)

  const size = file.length
  const download = new URL(req.url).searchParams.has("download")
  const headers = new Headers({
    "content-type": "application/pdf",
    "accept-ranges": "bytes",
    // A file id never changes content; a new upload gets a new id.
    "cache-control": "private, max-age=31536000, immutable",
    etag: `"${id}"`,
    "content-disposition": contentDisposition(download ? "attachment" : "inline", file.filename),
    "x-content-type-options": "nosniff",
  })

  const range = parseRange(req.headers.get("range"), size)
  if (range === "unsatisfiable") {
    headers.set("content-range", `bytes */${size}`)
    return new Response(null, { status: 416, headers })
  }
  const [start, end] = range ?? [0, size]
  headers.set("content-length", String(end - start))
  if (range) headers.set("content-range", `bytes ${start}-${end - 1}/${size}`)
  return new Response(await openPdfStream(file, start, end), { status: range ? 206 : 200, headers })
})
