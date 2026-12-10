// Accounts and sign-in. Passwords are kept as salted scrypt hashes; a session is a random token in an
// HttpOnly cookie, stored in the database only as its SHA-256 hash, so sessions can be revoked at once
// (signing out, a password change, a deleted account). The first start creates the admin account from
// ADMIN_ID / ADMIN_PASSWORD and gives it everything saved before accounts existed.
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto"
import type { Types } from "mongoose"
import { normalizeUsername, PASSWORD_MIN, SESSION_COOKIE, USERNAME_RULE } from "@/lib/accounts"
import type { MeDTO } from "@/lib/types"
import { HttpError } from "./errors"
import { LoginAttempt, Note, Review, Session, Skill, User, type Role } from "./models"
import { assignUnownedPdfs } from "./pdf"

export { SESSION_COOKIE }
const DAY = 86_400_000
const SESSION_DAYS = 30
/** A session used with less than this left is extended back to SESSION_DAYS. */
const RENEW_BELOW_DAYS = 20

export interface SessionUser {
  id: Types.ObjectId
  username: string
  role: Role
}

export interface ActiveSession {
  user: SessionUser
  tokenHash: string
  expiresAt: Date
}

/** What each role may use. Flashcards are the admin's alone. */
export const canUseFlashcards = (user: Pick<SessionUser, "role">) => user.role === "admin"

export function meDTO(user: SessionUser): MeDTO {
  return {
    user: { id: String(user.id), username: user.username, role: user.role },
    features: { flashcards: canUseFlashcards(user) },
  }
}

export function requireFlashcards(user: Pick<SessionUser, "role">) {
  if (!canUseFlashcards(user)) throw new HttpError(403, "Flashcards are only available on the admin account.")
}

// ───────────── Passwords ─────────────

interface ScryptCost {
  N: number
  r: number
  p: number
}

const COST: ScryptCost = { N: 16384, r: 8, p: 1 }
const KEY_BYTES = 64

function derive(password: string, salt: Buffer, cost: ScryptCost): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize("NFKC"), salt, KEY_BYTES, { ...cost, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key))),
  )
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await derive(password, salt, COST)
  return ["scrypt", COST.N, COST.r, COST.p, salt.toString("base64"), key.toString("base64")].join("$")
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, N, r, p, salt, key] = stored.split("$")
  if (scheme !== "scrypt" || !salt || !key) return false
  const expected = Buffer.from(key, "base64")
  const actual = await derive(password, Buffer.from(salt, "base64"), { N: Number(N), r: Number(r), p: Number(p) })
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

// Checked when the user ID doesn't exist, so a wrong ID takes as long to reject as a wrong password.
let decoy: Promise<string> | null = null
export async function burnPasswordCheck(password: string) {
  decoy ??= hashPassword(randomBytes(12).toString("base64"))
  await verifyPassword(password, await decoy)
}

// ───────────── Cookies & sessions ─────────────

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex")

function isHttps(req: Request): boolean {
  if (new URL(req.url).protocol === "https:") return true
  return req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https"
}

export function readCookie(req: Request, name = SESSION_COOKIE): string | null {
  const header = req.headers.get("cookie")
  if (!header) return null
  for (const part of header.split(";")) {
    const at = part.indexOf("=")
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim()
  }
  return null
}

export function sessionCookie(req: Request, token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}${isHttps(req) ? "; Secure" : ""}`
}

export function clearedSessionCookie(req: Request): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isHttps(req) ? "; Secure" : ""}`
}

/** Starts a session and returns the token for the cookie. */
export async function createSession(userId: Types.ObjectId, req: Request): Promise<string> {
  const token = randomBytes(32).toString("base64url")
  await Session.create({
    tokenHash: sha256(token),
    userId,
    expiresAt: new Date(Date.now() + SESSION_DAYS * DAY),
    userAgent: (req.headers.get("user-agent") ?? "").slice(0, 300),
  })
  return token
}

export async function readSession(req: Request): Promise<ActiveSession | null> {
  const token = readCookie(req)
  if (!token || token.length > 128) return null
  const tokenHash = sha256(token)
  const session = await Session.findOne({ tokenHash, expiresAt: { $gt: new Date() } }, { userId: 1, expiresAt: 1 }).lean()
  if (!session) return null
  const user = await User.findById(session.userId, { username: 1, role: 1 }).lean()
  if (!user) return null
  return { user: { id: user._id, username: user.username, role: user.role }, tokenHash, expiresAt: session.expiresAt }
}

/** Extends a session that's being used, so active people stay signed in. True when it was extended. */
export async function renewSession(session: ActiveSession): Promise<boolean> {
  if (session.expiresAt.getTime() - Date.now() > RENEW_BELOW_DAYS * DAY) return false
  await Session.updateOne({ tokenHash: session.tokenHash }, { $set: { expiresAt: new Date(Date.now() + SESSION_DAYS * DAY) } })
  return true
}

export async function endSession(req: Request) {
  const token = readCookie(req)
  if (token) await Session.deleteOne({ tokenHash: sha256(token) })
}

/** Signs an account out everywhere (optionally keeping the session making the change). */
export async function endUserSessions(userId: Types.ObjectId, keepTokenHash?: string) {
  await Session.deleteMany({ userId, ...(keepTokenHash ? { tokenHash: { $ne: keepTokenHash } } : {}) })
}

/** The signed-in account, or a 401. */
export async function requireSession(req: Request): Promise<ActiveSession> {
  await ensureAccounts()
  const session = await readSession(req)
  if (!session) throw new HttpError(401, "Please sign in.")
  return session
}

// ───────────── Sign-in throttling ─────────────

const WINDOW_MS = 15 * 60_000
const MAX_PER_ADDRESS = 10 // wrong passwords for one ID from one address
const MAX_PER_ACCOUNT = 60 // for one ID from anywhere

function clientAddress(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local"
}

function attemptKeys(username: string, req: Request) {
  return [sha256(`address|${username}|${clientAddress(req)}`), sha256(`account|${username}`)] as const
}

export async function assertLoginAllowed(username: string, req: Request) {
  const [address, account] = attemptKeys(username, req)
  const now = new Date()
  const rows = await LoginAttempt.find({ _id: { $in: [address, account] }, expiresAt: { $gt: now } }).lean()
  const count = (id: string) => rows.find((r) => r._id === id)?.count ?? 0
  if (count(address) >= MAX_PER_ADDRESS || count(account) >= MAX_PER_ACCOUNT) {
    throw new HttpError(429, "Too many wrong passwords. Wait 15 minutes, then try again.")
  }
}

export async function recordFailedLogin(username: string, req: Request) {
  const now = Date.now()
  await Promise.all(
    attemptKeys(username, req).map(async (_id) => {
      const live = await LoginAttempt.exists({ _id, expiresAt: { $gt: new Date(now) } })
      if (live) await LoginAttempt.updateOne({ _id }, { $inc: { count: 1 } })
      else await LoginAttempt.updateOne({ _id }, { $set: { count: 1, expiresAt: new Date(now + WINDOW_MS) } }, { upsert: true })
    }),
  )
}

export async function clearFailedLogins(username: string, req: Request) {
  const [address] = attemptKeys(username, req)
  await LoginAttempt.deleteOne({ _id: address })
}

// ───────────── The admin account ─────────────

declare global {
  var __mnemoAccounts: Promise<void> | undefined
}

const isDuplicateKey = (err: unknown) => (err as { code?: number } | null)?.code === 11000

function adminUsername(): string {
  const id = normalizeUsername(process.env.ADMIN_ID || "admin")
  if (!USERNAME_RULE.test(id)) {
    throw new HttpError(503, "ADMIN_ID must be 3–32 characters: lowercase letters, digits, dot, dash or underscore.")
  }
  return id
}

/**
 * Makes sure the admin account exists (created from ADMIN_ID / ADMIN_PASSWORD on the first start)
 * and owns every skill, note, review and PDF saved before accounts existed. Runs once per server.
 */
export function ensureAccounts(): Promise<void> {
  globalThis.__mnemoAccounts ??= setUpAccounts().catch((err) => {
    globalThis.__mnemoAccounts = undefined
    throw err
  })
  return globalThis.__mnemoAccounts
}

async function setUpAccounts() {
  const password = process.env.ADMIN_PASSWORD
  let admin = await User.findOne({ role: "admin" }, { _id: 1 }).sort({ createdAt: 1 }).lean()
  if (!admin) {
    if (!password) throw new HttpError(503, "There's no admin account yet. Add ADMIN_PASSWORD (and ADMIN_ID) to the .env file, then restart the app.")
    if (password.length < PASSWORD_MIN) throw new HttpError(503, `ADMIN_PASSWORD must be at least ${PASSWORD_MIN} characters.`)
    const username = adminUsername()
    try {
      const created = await User.create({ username, passwordHash: await hashPassword(password), role: "admin" })
      admin = { _id: created._id }
    } catch (err) {
      if (!isDuplicateKey(err)) throw err
      // Another server instance created it at the same moment — or the ID is taken by a regular account.
      const existing = await User.findOne({ username }, { role: 1 }).lean()
      if (existing?.role !== "admin") throw new HttpError(503, `The admin ID “${username}” is already used by another account. Set a different ADMIN_ID.`)
      admin = { _id: existing._id }
    }
  } else if (process.env.ADMIN_RESET === "true" && password) {
    // Recovery for a forgotten admin password: remove ADMIN_RESET again afterwards.
    await User.updateOne({ _id: admin._id }, { $set: { passwordHash: await hashPassword(password) } })
    await endUserSessions(admin._id)
  }
  await claimUnownedData(admin._id)
}

/** Data saved before accounts existed has no owner: it's the admin's. */
async function claimUnownedData(adminId: Types.ObjectId) {
  const unowned = { ownerId: { $exists: false } }
  const claim = { $set: { ownerId: adminId } }
  await Promise.all([
    Skill.updateMany(unowned, claim, { timestamps: false }),
    Note.updateMany(unowned, claim, { timestamps: false }),
    Review.updateMany(unowned, claim),
    assignUnownedPdfs(adminId),
  ])
}
