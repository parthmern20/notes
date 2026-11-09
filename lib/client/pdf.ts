"use client"

import { useSyncExternalStore } from "react"
import { mutate } from "swr"
import { formatBytes, isPdfHeader, PDF_BLOCK_BYTES, PDF_MAX_BLOCKS_PER_REQUEST, PDF_MAX_BYTES } from "@/lib/pdf"
import type { PdfDTO, PdfUploadDTO } from "@/lib/types"
import { downloadBlob } from "@/lib/utils"
import { ApiError, apiFetch, errorMessage, PDF_KEY } from "./api"

export const pdfFileUrl = (id: string) => `/api/pdf/files/${id}`

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// ───────────── The copy saved on this device (IndexedDB) ─────────────

const CACHE_DB = "mnemo-pdf"
const CACHE_STORE = "files"
const CACHE_KEY = "current"

function withCache<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open(CACHE_DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(CACHE_STORE)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(CACHE_STORE, mode)
      const request = run(tx.objectStore(CACHE_STORE))
      tx.oncomplete = () => {
        db.close()
        resolve(request.result as T)
      }
      tx.onerror = tx.onabort = () => {
        db.close()
        reject(tx.error ?? request.error)
      }
    }
  })
}

/** The PDF saved on this device, if it's the one with this id. Storage can be unavailable (private mode). */
export async function readCachedPdf(id: string): Promise<Blob | null> {
  try {
    const hit = await withCache<{ id: string; blob: Blob } | undefined>("readonly", (s) => s.get(CACHE_KEY))
    return hit?.id === id ? hit.blob : null
  } catch {
    return null
  }
}

/** Keeps one PDF on this device; saving a new one replaces the old copy. */
export async function cachePdf(id: string, blob: Blob): Promise<boolean> {
  try {
    await withCache("readwrite", (s) => s.put({ id, blob }, CACHE_KEY))
    return true
  } catch {
    return false
  }
}

export async function clearCachedPdf() {
  try {
    await withCache("readwrite", (s) => s.delete(CACHE_KEY))
  } catch {
    // Nothing saved, or storage unavailable.
  }
}

// ───────────── Loading the file in blocks (HTTP range requests) ─────────────

export class PdfGoneError extends Error {
  constructor() {
    super("This PDF was replaced or removed.")
  }
}

const MISSING = 0
const LOADING = 1
const LOADED = 2

/**
 * Fetches a PDF in aligned blocks, only as they're needed, into one buffer. Every request stays
 * under ~3.6 MB, and each byte is fetched once however many readers ask for it.
 */
export class PdfByteLoader {
  readonly data: Uint8Array<ArrayBuffer>
  loaded = 0
  onProgress: ((loaded: number) => void) | null = null
  private readonly blocks: number
  private readonly state: Uint8Array
  private readonly inflight = new Map<number, Promise<void>>()
  private readonly controller = new AbortController()

  constructor(
    private readonly url: string,
    readonly size: number,
  ) {
    this.data = new Uint8Array(size)
    this.blocks = Math.ceil(size / PDF_BLOCK_BYTES)
    this.state = new Uint8Array(this.blocks)
  }

  get complete() {
    return this.loaded >= this.size
  }

  /** Resolves once bytes [begin, end) are loaded. */
  ensure(begin: number, end: number): Promise<void> {
    const waits: Promise<void>[] = []
    const last = Math.min(this.blocks - 1, Math.floor((end - 1) / PDF_BLOCK_BYTES))
    let run = -1
    for (let b = Math.floor(begin / PDF_BLOCK_BYTES); b <= last + 1; b++) {
      const missing = b <= last && this.state[b] === MISSING
      if (run >= 0 && (!missing || b - run === PDF_MAX_BLOCKS_PER_REQUEST)) {
        waits.push(this.fetchBlocks(run, b))
        run = -1
      }
      if (missing && run < 0) run = b
      if (b <= last && this.state[b] === LOADING) waits.push(this.inflight.get(b)!)
    }
    return Promise.all(waits).then(() => undefined)
  }

  /** Loads everything still missing, one request at a time so on-screen pages stay first in line. */
  async loadAll(): Promise<Uint8Array<ArrayBuffer>> {
    for (let b = 0; b < this.blocks; ) {
      if (this.state[b] === LOADED) {
        b++
      } else if (this.state[b] === LOADING) {
        await this.inflight.get(b)
      } else {
        let to = b + 1
        while (to < this.blocks && to - b < PDF_MAX_BLOCKS_PER_REQUEST && this.state[to] === MISSING) to++
        await this.fetchBlocks(b, to)
        b = to
      }
    }
    return this.data
  }

  destroy() {
    this.controller.abort()
  }

  private fetchBlocks(from: number, to: number): Promise<void> {
    const start = from * PDF_BLOCK_BYTES
    const end = Math.min(to * PDF_BLOCK_BYTES, this.size)
    this.state.fill(LOADING, from, to)
    const done = this.fetchRange(start, end)
      .then(
        (bytes) => {
          this.data.set(bytes, start)
          this.state.fill(LOADED, from, to)
          this.loaded += end - start
          this.onProgress?.(this.loaded)
        },
        (err) => {
          this.state.fill(MISSING, from, to)
          throw err
        },
      )
      .finally(() => {
        for (let b = from; b < to; b++) this.inflight.delete(b)
      })
    for (let b = from; b < to; b++) this.inflight.set(b, done)
    return done
  }

  private async fetchRange(start: number, end: number): Promise<Uint8Array> {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(this.url, { headers: { range: `bytes=${start}-${end - 1}` }, signal: this.controller.signal })
        if (res.status === 404) throw new PdfGoneError()
        if (!res.ok) throw new Error(`Couldn't load the PDF (${res.status})`)
        const bytes = new Uint8Array(await res.arrayBuffer())
        if (res.status === 206 && bytes.byteLength === end - start) return bytes
        if (res.status === 200 && bytes.byteLength === this.size) return bytes.subarray(start, end)
        throw new Error("Part of the PDF arrived incomplete")
      } catch (err) {
        if (err instanceof PdfGoneError || this.controller.signal.aborted || attempt >= 3) throw err
        await sleep(500 * 3 ** attempt)
      }
    }
  }
}

/** Saves the PDF to the device: from the copy saved here when there is one, otherwise fetched in parts. */
export async function downloadPdf(pdf: PdfDTO, loader?: PdfByteLoader | null): Promise<void> {
  let blob = await readCachedPdf(pdf.id)
  if (!blob) {
    const source = loader?.size === pdf.size ? loader : new PdfByteLoader(pdfFileUrl(pdf.id), pdf.size)
    blob = new Blob([await source.loadAll()], { type: "application/pdf" })
    void cachePdf(pdf.id, blob)
  }
  downloadBlob(pdf.name, blob)
}

// ───────────── Uploading (in parts, with progress) ─────────────

export type PdfUploadState =
  | { status: "idle" }
  | {
      status: "uploading"
      name: string
      size: number
      /** Bytes sent, for the progress bar. */
      sent: number
      /** Bytes the server has confirmed saving, for speed and time left. */
      saved: number
      startedAt: number
    }
  | { status: "finishing"; name: string; size: number }
  | { status: "done"; pdf: PdfDTO }
  | { status: "error"; name: string; message: string }

const IDLE: PdfUploadState = { status: "idle" }
/** Parts in flight at once. More doesn't help a slow link, and can starve the server's database connection. */
const UPLOAD_LANES = 2

let uploadState: PdfUploadState = IDLE
let activeUpload: AbortController | null = null
const listeners = new Set<() => void>()

function setUploadState(next: PdfUploadState) {
  uploadState = next
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Upload progress, shared app-wide so an upload keeps going (and showing) across pages. */
export const usePdfUpload = () =>
  useSyncExternalStore(
    subscribe,
    () => uploadState,
    () => IDLE,
  )

export const isUploadingPdf = () => activeUpload !== null

/** Why this file can't be uploaded, or null when it's fine. */
export async function checkPdfFile(file: File): Promise<string | null> {
  if (file.size === 0) return "This file is empty."
  if (file.size > PDF_MAX_BYTES) return `This PDF is ${formatBytes(file.size)}. The limit is 50 MB.`
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
  return isPdfHeader(head) ? null : `“${file.name}” isn't a PDF.`
}

function sendPart(url: string, part: Blob, signal: AbortSignal, onProgress: (sent: number) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Upload cancelled", "AbortError"))
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    const settle = (fn: () => void) => {
      signal.removeEventListener("abort", abort)
      fn()
    }
    signal.addEventListener("abort", abort, { once: true })
    xhr.open("PUT", url)
    xhr.setRequestHeader("content-type", "application/octet-stream")
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () =>
      settle(() => {
        if (xhr.status >= 200 && xhr.status < 300) return resolve()
        let message = `Upload failed (${xhr.status})`
        try {
          message = (JSON.parse(xhr.responseText) as { error?: string }).error ?? message
        } catch {
          // Not JSON (e.g. a proxy error page) — keep the generic message.
        }
        reject(new ApiError(xhr.status, message))
      })
    xhr.onerror = () =>
      settle(() => reject(new ApiError(0, "The connection dropped while uploading. Check your network and try again.")))
    xhr.onabort = () => settle(() => reject(new DOMException("Upload cancelled", "AbortError")))
    xhr.send(part)
  })
}

/** Retries network failures and 5xx responses (except a full database) with backoff: 1, 2, 4, 8 s. */
async function withRetry(run: () => Promise<void>, signal: AbortSignal, tries = 5): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run()
    } catch (err) {
      const retryable = err instanceof ApiError && (err.status === 0 || (err.status >= 500 && err.status !== 507))
      if (!retryable || signal.aborted || attempt >= tries) throw err
      await sleep(1000 * 2 ** (attempt - 1))
    }
  }
}

/**
 * Uploads a PDF in parts, replacing the one in the app once every part has arrived. Resolves with
 * the saved PDF, or null when the file was rejected, the upload failed (see `usePdfUpload`) or it
 * was cancelled.
 */
export async function uploadPdf(file: File): Promise<PdfDTO | null> {
  if (activeUpload) return null
  const controller = new AbortController()
  const { signal } = controller
  activeUpload = controller
  let uploadId: string | null = null

  // Closing the tab mid-upload: warn first, and if they leave anyway, discard the partial upload.
  const warn = (e: BeforeUnloadEvent) => {
    e.preventDefault()
    e.returnValue = "" // some browsers still need this to show the prompt
  }
  const discard = () => {
    if (uploadId) void fetch(`/api/pdf/uploads/${uploadId}`, { method: "DELETE", keepalive: true }).catch(() => {})
  }
  window.addEventListener("beforeunload", warn)
  window.addEventListener("pagehide", discard)

  try {
    const problem = await checkPdfFile(file)
    if (problem) throw new ApiError(400, problem)
    const startedAt = Date.now()
    setUploadState({ status: "uploading", name: file.name, size: file.size, sent: 0, saved: 0, startedAt })

    const session = await apiFetch<PdfUploadDTO>("/api/pdf/uploads", {
      method: "POST",
      json: { name: file.name, size: file.size },
      signal,
    })
    uploadId = session.id

    // A part's bytes can reach the server well before it has saved them (e.g. a remote database),
    // so in-flight parts stop just short of done, and speed is measured on saved bytes only.
    const sent = new Array<number>(session.parts).fill(0)
    let saved = 0
    let frame = 0
    const report = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0
        if (uploadState.status === "uploading") setUploadState({ ...uploadState, sent: sent.reduce((a, b) => a + b, 0), saved })
      })
    }
    let next = 0
    const lane = async () => {
      while (next < session.parts) {
        const index = next++
        const part = file.slice(index * session.partSize, (index + 1) * session.partSize)
        await withRetry(
          () =>
            sendPart(`/api/pdf/uploads/${session.id}/parts/${index}`, part, signal, (n) => {
              sent[index] = Math.min(n, part.size * 0.95)
              report()
            }),
          signal,
        )
        sent[index] = part.size
        saved += part.size
        report()
      }
    }
    await Promise.all(Array.from({ length: Math.min(UPLOAD_LANES, session.parts) }, lane))

    setUploadState({ status: "finishing", name: file.name, size: file.size })
    const pdf = await apiFetch<PdfDTO>(`/api/pdf/uploads/${session.id}`, { method: "POST", signal })
    uploadId = null // saved — nothing left to discard
    await cachePdf(pdf.id, file) // the file is already here, so reading it needs no download
    await mutate(PDF_KEY, pdf, { revalidate: false })
    setUploadState({ status: "done", pdf })
    return pdf
  } catch (err) {
    const cancelled = signal.aborted
    controller.abort() // stop the other parts
    discard()
    setUploadState(cancelled ? IDLE : { status: "error", name: file.name, message: errorMessage(err) })
    return null
  } finally {
    activeUpload = null
    window.removeEventListener("beforeunload", warn)
    window.removeEventListener("pagehide", discard)
  }
}

export function cancelPdfUpload() {
  activeUpload?.abort()
}

/** Clears a finished or failed upload's status. */
export function dismissPdfUpload() {
  if (uploadState.status === "done" || uploadState.status === "error") setUploadState(IDLE)
}
