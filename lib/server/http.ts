import mongoose from "mongoose"
import { NextResponse } from "next/server"
import { ZodError, type ZodType } from "zod"
import { resolveTimeZone } from "@/lib/dates"
import { clearedSessionCookie, readCookie, requireSession, type SessionUser } from "./auth"
import { connectDB, DatabaseConfigError } from "./db"
import { HttpError } from "./errors"

export { HttpError }
export type { SessionUser }

function isConnectionError(err: unknown): boolean {
  if (err instanceof DatabaseConfigError) return true
  const e = err as { name?: string; syscall?: string; errorResponse?: unknown; cause?: unknown } | null
  const name = e?.name ?? ""
  if (/MongooseServerSelectionError|MongoServerSelectionError|MongoNetwork(Timeout)?Error/.test(name) || e?.syscall === "querySrv") return true
  // Bulk writes wrap the connection failure (MongoBulkWriteError → MongoServerSelectionError).
  return e?.name === "MongoBulkWriteError" && (isConnectionError(e.errorResponse) || isConnectionError(e.cause))
}

/** Atlas refuses writes once a cluster is over its storage quota ("you are over your space quota"). */
function isQuotaError(err: unknown): boolean {
  return /space quota/i.test((err as { message?: string } | null)?.message ?? "")
}

function errorResponse(err: unknown, req: Request): Response {
  if (err instanceof HttpError) {
    const res = NextResponse.json({ error: err.message, details: err.details }, { status: err.status })
    // A cookie that no longer opens a session (expired, signed out elsewhere) is dropped, so the
    // sign-in page doesn't keep sending the browser back here.
    if (err.status === 401 && readCookie(req)) res.headers.append("set-cookie", clearedSessionCookie(req))
    return res
  }
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }))
    const first = details[0]
    return NextResponse.json(
      { error: first ? `${first.path ? first.path + ": " : ""}${first.message}` : "Invalid request", details },
      { status: 400 },
    )
  }
  if (err instanceof mongoose.Error.ValidationError) {
    return NextResponse.json({ error: err.message }, { status: 400 })
  }
  if (err instanceof mongoose.Error.CastError) {
    return NextResponse.json({ error: "Not found" }, { status: 404 })
  }
  if (isConnectionError(err)) {
    console.error("[db]", err)
    const message =
      err instanceof DatabaseConfigError
        ? err.message
        : "Can't reach the database. Check MONGODB_URI, your network and the Atlas IP access list."
    return NextResponse.json({ error: message }, { status: 503 })
  }
  if (isQuotaError(err)) {
    return NextResponse.json(
      { error: "Your MongoDB storage is full. Free up space in Atlas (or upgrade the cluster), then try again." },
      { status: 507 },
    )
  }
  console.error("[api]", err)
  return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 })
}

/**
 * Refuses requests that change data when they come from another site. The session cookie is
 * SameSite=Lax already; this is a second lock on the door.
 */
function assertSameOrigin(req: Request) {
  if (req.method === "GET" || req.method === "HEAD") return
  const origin = req.headers.get("origin")
  if (!origin) return // not sent by a browser
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host")
  let from: string | null = null
  try {
    from = new URL(origin).host
  } catch {
    from = null
  }
  if (!host || from !== host) throw new HttpError(403, "This request came from another site and was refused.")
}

/**
 * Wraps a route handler for a signed-in account: connects to the database, checks the session (and
 * the role, with `auth: "admin"`), passes the account to the handler and maps thrown errors to JSON.
 * Every query a handler makes must be scoped to `user.id`.
 */
export function route<Ctx>(
  handler: (req: Request, ctx: Ctx, user: SessionUser) => Promise<Response>,
  { auth = "user" }: { auth?: "user" | "admin" } = {},
) {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    try {
      assertSameOrigin(req)
      await connectDB()
      const { user } = await requireSession(req)
      if (auth === "admin" && user.role !== "admin") throw new HttpError(403, "Only the admin can do that.")
      return await handler(req, ctx, user)
    } catch (err) {
      return errorResponse(err, req)
    }
  }
}

/** For the few routes that work signed out — signing in, for one. */
export function publicRoute<Ctx>(handler: (req: Request, ctx: Ctx) => Promise<Response>) {
  return async (req: Request, ctx: Ctx): Promise<Response> => {
    try {
      assertSameOrigin(req)
      await connectDB()
      return await handler(req, ctx)
    } catch (err) {
      return errorResponse(err, req)
    }
  }
}

export function json<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, init)
}

export async function readJson<T>(req: Request, schema: ZodType<T>, maxBytes = 12 * 1024 * 1024): Promise<T> {
  const length = Number(req.headers.get("content-length") ?? 0)
  if (length > maxBytes) throw new HttpError(413, "This note is too large. Try smaller images.")
  let body: unknown
  try {
    body = await req.json()
  } catch {
    throw new HttpError(400, "Request body must be valid JSON")
  }
  return schema.parse(body)
}

/** Reads a raw request body, refusing anything larger than `maxBytes` (even without a Content-Length). */
export async function readBytes(req: Request, maxBytes: number): Promise<Uint8Array> {
  const tooLarge = () => new HttpError(413, "Request body is too large")
  if (Number(req.headers.get("content-length") ?? 0) > maxBytes) throw tooLarge()
  const parts: Uint8Array[] = []
  let total = 0
  const reader = req.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw tooLarge()
    }
    parts.push(value)
  }
  return Buffer.concat(parts, total)
}

/**
 * Parses a single `Range: bytes=…` header into [start, end) for a body of `size` bytes.
 * Returns null when there is no usable range (serve the whole body) and "unsatisfiable" for a 416.
 */
export function parseRange(header: string | null, size: number): [number, number] | null | "unsatisfiable" {
  const m = header && /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (!m[1] && !m[2])) return null
  if (!m[1]) {
    const suffix = Number(m[2])
    return suffix > 0 && size > 0 ? [Math.max(0, size - suffix), size] : "unsatisfiable"
  }
  const start = Number(m[1])
  if (m[2] && Number(m[2]) < start) return null
  if (start >= size) return "unsatisfiable"
  return [start, m[2] ? Math.min(Number(m[2]) + 1, size) : size]
}

/** A Content-Disposition value that keeps non-ASCII filenames intact (RFC 6266 / 5987). */
export function contentDisposition(type: "inline" | "attachment", filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_")
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

export function toObjectId(id: string): mongoose.Types.ObjectId {
  if (!/^[a-f0-9]{24}$/i.test(id)) throw new HttpError(404, "Not found")
  return new mongoose.Types.ObjectId(id)
}

export function timeZoneOf(req: Request): string {
  return resolveTimeZone(req.headers.get("x-timezone"))
}

export type IdContext = { params: Promise<{ id: string }> }
