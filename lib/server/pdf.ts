import { mongo } from "mongoose"
import { cleanPdfName, isPdfHeader, PDF_CHUNK_BYTES, PDF_MAX_BYTES, PDF_PART_BYTES, partCount, partLength } from "@/lib/pdf"
import type { PdfDTO, PdfUploadDTO } from "@/lib/types"
import { connectDB } from "./db"
import { HttpError } from "./errors"

// Each account keeps one PDF, stored with the GridFS layout (`pdfs.files` + `pdfs.chunks`) so standard
// MongoDB tools can read it too; the owner is in the file's `metadata.ownerId`. Uploads arrive in parts
// and are tracked in `pdfs.uploads`; the new file only replaces the old one once every part has arrived.

const BUCKET = "pdfs"
/** An upload that hasn't received a part for this long is treated as abandoned. */
const UPLOAD_IDLE_MS = 30 * 60_000

export const PDF_GONE = "This PDF was replaced or removed."
const UPLOAD_GONE = "This upload expired or was cancelled. Please upload the PDF again."

export interface PdfFileDoc {
  _id: mongo.ObjectId
  length: number
  chunkSize: number
  uploadDate: Date
  filename: string
  metadata: { ownerId: mongo.ObjectId; contentType: string; pages: number | null; lastPage: number; readAt: Date | null }
}

interface PdfChunkDoc {
  files_id: mongo.ObjectId
  n: number
  data: Buffer
}

interface PdfUploadDoc {
  _id: mongo.ObjectId
  ownerId: mongo.ObjectId
  filename: string
  length: number
  chunkSize: number
  partSize: number
  state: "uploading" | "completing"
  createdAt: Date
  updatedAt: Date
}

declare global {
  var __mnemoPdfIndexes: Promise<unknown> | undefined
}

async function store() {
  const { connection } = await connectDB()
  const db = connection.db
  if (!db) throw new Error("Database connection is not ready")
  const files = db.collection<PdfFileDoc>(`${BUCKET}.files`)
  const chunks = db.collection<PdfChunkDoc>(`${BUCKET}.chunks`)
  const uploads = db.collection<PdfUploadDoc>(`${BUCKET}.uploads`)
  globalThis.__mnemoPdfIndexes ??= Promise.all([
    chunks.createIndex({ files_id: 1, n: 1 }, { unique: true }),
    files.createIndex({ filename: 1, uploadDate: 1 }),
    files.createIndex({ "metadata.ownerId": 1, uploadDate: -1 }),
  ]).catch((err) => {
    globalThis.__mnemoPdfIndexes = undefined
    throw err
  })
  await globalThis.__mnemoPdfIndexes
  return { files, chunks, uploads }
}

type Store = Awaited<ReturnType<typeof store>>

const newestFirst = { uploadDate: -1, _id: -1 } as const

export function pdfDTO(doc: PdfFileDoc): PdfDTO {
  return {
    id: doc._id.toHexString(),
    name: doc.filename,
    size: doc.length,
    uploadedAt: doc.uploadDate.toISOString(),
    pages: doc.metadata?.pages ?? null,
    lastPage: doc.metadata?.lastPage ?? 1,
    readAt: doc.metadata?.readAt ? doc.metadata.readAt.toISOString() : null,
  }
}

const ownedBy = (owner: mongo.ObjectId) => ({ "metadata.ownerId": owner })

/** The account's PDF: its newest one, should a replacement still be cleaning up. */
export async function getCurrentPdf(owner: mongo.ObjectId): Promise<PdfFileDoc | null> {
  const { files } = await store()
  return files.findOne(ownedBy(owner), { sort: newestFirst })
}

export async function getPdf(owner: mongo.ObjectId, id: mongo.ObjectId): Promise<PdfFileDoc | null> {
  const { files } = await store()
  return files.findOne({ _id: id, ...ownedBy(owner) })
}

/** PDFs (and unfinished uploads) from before accounts existed go to `owner` — the admin. */
export async function assignUnownedPdfs(owner: mongo.ObjectId) {
  const { files, uploads } = await store()
  await Promise.all([
    files.updateMany({ "metadata.ownerId": { $exists: false } }, { $set: { "metadata.ownerId": owner } }),
    uploads.updateMany({ ownerId: { $exists: false } }, { $set: { ownerId: owner } }),
  ])
}

async function deleteFiles({ files, chunks }: Store, ids: mongo.ObjectId[]) {
  if (!ids.length) return
  // File records first, so a half-deleted PDF is never served.
  await files.deleteMany({ _id: { $in: ids } })
  await chunks.deleteMany({ files_id: { $in: ids } })
}

async function removeOlderPdfs(s: Store, owner: mongo.ObjectId) {
  const all = await s.files.find(ownedBy(owner), { projection: { _id: 1 }, sort: newestFirst }).toArray()
  await deleteFiles(
    s,
    all.slice(1).map((d) => d._id),
  )
}

/** Removes abandoned uploads, and chunks that belong to neither a PDF nor an upload. */
async function sweep(s: Store) {
  const idleSince = new Date(Date.now() - UPLOAD_IDLE_MS)
  for (const { _id } of await s.uploads.find({ updatedAt: { $lt: idleSince } }, { projection: { _id: 1 } }).toArray()) {
    // An upload that crashed while completing may already have its file saved; keep that file.
    const saved = await s.files.countDocuments({ _id }, { limit: 1 })
    await s.uploads.deleteOne({ _id })
    if (!saved) await s.chunks.deleteMany({ files_id: _id })
  }
  // Uploads are read before files: completing saves the file before deleting the upload record,
  // so a live id always shows up in at least one of the two lists.
  const live = [
    ...(await s.uploads.find({}, { projection: { _id: 1 } }).toArray()),
    ...(await s.files.find({}, { projection: { _id: 1 } }).toArray()),
  ].map((d) => d._id)
  // Ids minted in the last few minutes may belong to an upload that started after those reads.
  const settled = mongo.ObjectId.createFromTime(Math.floor((Date.now() - 10 * 60_000) / 1000))
  await s.chunks.deleteMany({ files_id: { $nin: live, $lt: settled } })
}

export async function startPdfUpload(owner: mongo.ObjectId, name: string, size: number): Promise<PdfUploadDTO> {
  if (size <= 0) throw new HttpError(400, "This file is empty.")
  if (size > PDF_MAX_BYTES) throw new HttpError(413, "PDFs can be up to 50 MB.")
  const s = await store()
  await sweep(s)
  const now = new Date()
  const upload: PdfUploadDoc = {
    _id: new mongo.ObjectId(),
    ownerId: owner,
    filename: cleanPdfName(name),
    length: size,
    chunkSize: PDF_CHUNK_BYTES,
    partSize: PDF_PART_BYTES,
    state: "uploading",
    createdAt: now,
    updatedAt: now,
  }
  await s.uploads.insertOne(upload)
  return { id: upload._id.toHexString(), partSize: upload.partSize, parts: partCount(size, upload.partSize) }
}

export async function writePdfPart(owner: mongo.ObjectId, uploadId: mongo.ObjectId, index: number, bytes: Uint8Array) {
  const s = await store()
  const upload = await s.uploads.findOne({ _id: uploadId, ownerId: owner, state: "uploading" })
  if (!upload) throw new HttpError(404, UPLOAD_GONE)
  const parts = partCount(upload.length, upload.partSize)
  if (index < 0 || index >= parts) throw new HttpError(400, "Invalid part number")
  if (bytes.byteLength !== partLength(upload.length, index, upload.partSize)) {
    throw new HttpError(400, `Part ${index + 1} of ${parts} arrived incomplete. Please try again.`)
  }
  if (index === 0 && !isPdfHeader(bytes)) throw new HttpError(415, "This file isn't a PDF.")

  // Parts are whole multiples of the chunk size, so every part starts on a chunk boundary.
  const firstChunk = (index * upload.partSize) / upload.chunkSize
  const ops: mongo.AnyBulkWriteOperation<PdfChunkDoc>[] = []
  for (let offset = 0, n = firstChunk; offset < bytes.byteLength; offset += upload.chunkSize, n++) {
    const data = Buffer.from(bytes.buffer, bytes.byteOffset + offset, Math.min(upload.chunkSize, bytes.byteLength - offset))
    // Upserts make a retried part harmless.
    ops.push({ replaceOne: { filter: { files_id: uploadId, n }, replacement: { files_id: uploadId, n, data }, upsert: true } })
  }
  await s.chunks.bulkWrite(ops, { ordered: false })

  const { matchedCount } = await s.uploads.updateOne({ _id: uploadId }, { $set: { updatedAt: new Date() } })
  if (!matchedCount && !(await s.files.countDocuments({ _id: uploadId }, { limit: 1 }))) {
    // The upload was cancelled while this part was being written.
    await s.chunks.deleteMany({ files_id: uploadId })
    throw new HttpError(404, UPLOAD_GONE)
  }
}

export async function completePdfUpload(owner: mongo.ObjectId, uploadId: mongo.ObjectId): Promise<PdfDTO> {
  const s = await store()
  const saved = await s.files.findOne({ _id: uploadId, ...ownedBy(owner) })
  if (saved) return pdfDTO(saved) // a retry after the first attempt succeeded

  const upload = await s.uploads.findOneAndUpdate(
    { _id: uploadId, ownerId: owner, state: "uploading" },
    { $set: { state: "completing", updatedAt: new Date() } },
    { returnDocument: "after" },
  )
  if (!upload) throw new HttpError(404, UPLOAD_GONE)

  const received = await s.chunks.countDocuments({ files_id: uploadId })
  if (received !== Math.ceil(upload.length / upload.chunkSize)) {
    await s.uploads.deleteOne({ _id: uploadId })
    await s.chunks.deleteMany({ files_id: uploadId })
    throw new HttpError(409, "Part of the PDF didn't arrive. Please upload it again.")
  }

  const file: PdfFileDoc = {
    _id: uploadId,
    length: upload.length,
    chunkSize: upload.chunkSize,
    uploadDate: new Date(),
    filename: upload.filename,
    metadata: { ownerId: owner, contentType: "application/pdf", pages: null, lastPage: 1, readAt: null },
  }
  await s.files.insertOne(file)
  await s.uploads.deleteOne({ _id: uploadId })
  // The new PDF is live — only now does the previous one go.
  await removeOlderPdfs(s, owner)
  return pdfDTO(file)
}

export async function cancelPdfUpload(owner: mongo.ObjectId, uploadId: mongo.ObjectId) {
  const s = await store()
  const { deletedCount } = await s.uploads.deleteOne({ _id: uploadId, ownerId: owner, state: "uploading" })
  // Only an upload that was still in progress loses its chunks — never a saved PDF.
  if (deletedCount) await s.chunks.deleteMany({ files_id: uploadId })
}

/** Deletes the account's PDF, and any upload it has in progress. */
export async function deletePdf(owner: mongo.ObjectId) {
  const s = await store()
  const all = await s.files.find(ownedBy(owner), { projection: { _id: 1 } }).toArray()
  await deleteFiles(
    s,
    all.map((d) => d._id),
  )
  const pending = await s.uploads.find({ ownerId: owner }, { projection: { _id: 1 } }).toArray()
  if (pending.length) {
    await s.uploads.deleteMany({ ownerId: owner })
    await s.chunks.deleteMany({ files_id: { $in: pending.map((u) => u._id) } })
  }
}

export async function updatePdfProgress(owner: mongo.ObjectId, id: mongo.ObjectId, { page, pages }: { page?: number; pages?: number }): Promise<PdfDTO> {
  const { files } = await store()
  const $set: mongo.MatchKeysAndValues<PdfFileDoc> = { "metadata.readAt": new Date() }
  if (page !== undefined) $set["metadata.lastPage"] = page
  if (pages !== undefined) $set["metadata.pages"] = pages
  const doc = await files.findOneAndUpdate({ _id: id, ...ownedBy(owner) }, { $set }, { returnDocument: "after" })
  if (!doc) throw new HttpError(404, PDF_GONE)
  return pdfDTO(doc)
}

/** Streams bytes [start, end) of a PDF, reading only the chunks that cover them. */
export async function openPdfStream(file: PdfFileDoc, start: number, end: number): Promise<ReadableStream<Uint8Array>> {
  const { chunks } = await store()
  const size = file.chunkSize
  const first = Math.floor(start / size)
  const last = Math.floor((end - 1) / size)
  const cursor = chunks.find(
    { files_id: file._id, n: { $gte: first, $lte: last } },
    { sort: { n: 1 }, projection: { n: 1, data: 1 }, promoteBuffers: true, batchSize: 8 },
  )
  let expected = first
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await cursor.next()
        if (!chunk || chunk.n !== expected) {
          await cursor.close()
          console.error(`[pdf] ${file._id.toHexString()} is missing chunk ${expected}`)
          controller.error(new Error("PDF data is incomplete"))
          return
        }
        const offset = chunk.n * size
        const from = Math.max(0, start - offset)
        const to = Math.min(chunk.data.length, end - offset)
        controller.enqueue(new Uint8Array(chunk.data.buffer, chunk.data.byteOffset + from, to - from))
        if (++expected > last) {
          await cursor.close()
          controller.close()
        }
      } catch (err) {
        await cursor.close().catch(() => {})
        controller.error(err)
      }
    },
    cancel() {
      return cursor.close()
    },
  })
}
