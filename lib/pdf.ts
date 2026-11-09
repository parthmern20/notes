// Shared by the browser and the server. The app keeps exactly one PDF, stored in MongoDB GridFS
// (`pdfs.files` + `pdfs.chunks`); uploading a new one replaces it.

/** Largest PDF the app accepts (50 MB). */
export const PDF_MAX_BYTES = 50 * 1024 * 1024
/** GridFS chunk size — the GridFS default of 255 KB. */
export const PDF_CHUNK_BYTES = 255 * 1024
/** Uploads go up in parts of 15 chunks (~3.7 MB), under the 4.5 MB request cap of hosts like Vercel. */
export const PDF_PART_BYTES = PDF_CHUNK_BYTES * 15
/** The reader loads the file in blocks of 2 chunks; PDF.js range requests are aligned to this. */
export const PDF_BLOCK_BYTES = PDF_CHUNK_BYTES * 2
/** At most this many blocks (~3.6 MB) are fetched in one request. */
export const PDF_MAX_BLOCKS_PER_REQUEST = 7

export const partCount = (size: number, partSize = PDF_PART_BYTES) => Math.ceil(size / partSize)

export function partLength(size: number, index: number, partSize = PDF_PART_BYTES): number {
  return Math.max(0, Math.min(partSize, size - index * partSize))
}

/** True when the bytes start like a PDF. The `%PDF-` header may sit anywhere in the first 1024 bytes. */
export function isPdfHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 1024) - 5
  for (let i = 0; i <= limit; i++) {
    if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d) {
      return true
    }
  }
  return false
}

/** Strips folders and control characters and makes sure the name ends in `.pdf`. */
export function cleanPdfName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ""
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200)
  if (!cleaned || cleaned === ".pdf") return "document.pdf"
  return /\.pdf$/i.test(cleaned) ? cleaned : `${cleaned}.pdf`
}

/** 1024-based, labelled the way Windows Explorer shows sizes: 23.4 MB, 812 KB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ["KB", "MB", "GB"]
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}
