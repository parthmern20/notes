import mongoose from "mongoose"
import { canUseFlashcards } from "@/lib/server/auth"
import { json, readJson, route } from "@/lib/server/http"
import { Note, Review, Skill } from "@/lib/server/models"
import { backupSchema } from "@/lib/server/validators"
import type { BackupFile } from "@/lib/types"

// A backup holds one account's data: its skills, notes and review history.
export const GET = route(async (_req, _ctx, user) => {
  const mine = { ownerId: user.id }
  const [skills, notes, reviews] = await Promise.all([Skill.find(mine).lean(), Note.find(mine).lean(), Review.find(mine).lean()])
  const file: BackupFile = {
    app: "mnemo",
    version: 1,
    exportedAt: new Date().toISOString(),
    skills: skills as unknown as Record<string, unknown>[],
    notes: notes as unknown as Record<string, unknown>[],
    reviews: reviews as unknown as Record<string, unknown>[],
  }
  const date = file.exportedAt.slice(0, 10)
  return new Response(JSON.stringify(file), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="mnemo-backup-${user.username}-${date}.json"`,
    },
  })
})

const toId = (v: unknown) => (typeof v === "string" && /^[a-f0-9]{24}$/i.test(v) ? new mongoose.Types.ObjectId(v) : null)

/**
 * Upserts by _id into the signed-in account, so restoring the same backup twice is harmless. The
 * filter includes the owner: a record whose _id belongs to another account is skipped, never replaced.
 */
function upserts(docs: Record<string, unknown>[], ownerId: mongoose.Types.ObjectId) {
  return docs.flatMap((doc) => {
    const _id = toId(doc._id)
    return _id ? [{ replaceOne: { filter: { _id, ownerId }, replacement: { ...doc, _id, ownerId }, upsert: true } }] : []
  })
}

/** Writes what it can; records that clash with another account's ids are counted as skipped. */
async function write(model: mongoose.Model<never>, ops: ReturnType<typeof upserts>): Promise<{ written: number; skipped: number }> {
  if (!ops.length) return { written: 0, skipped: 0 }
  try {
    await model.bulkWrite(ops as never, { timestamps: false, ordered: false })
    return { written: ops.length, skipped: 0 }
  } catch (err) {
    const e = err as { name?: string; writeErrors?: { code?: number }[]; result?: unknown }
    const failed = e.writeErrors ?? []
    if (e.name !== "MongoBulkWriteError" || !failed.length || failed.some((w) => w.code !== 11000)) throw err
    return { written: ops.length - failed.length, skipped: failed.length }
  }
}

export const POST = route(async (req, _ctx, user) => {
  const data = await readJson(req, backupSchema, 200 * 1024 * 1024)
  // Flashcards (and their review history) only come along to the admin account.
  const flashcards = canUseFlashcards(user)
  const notes = flashcards ? data.notes : data.notes.map((n) => ({ ...n, flashcards: [] }))
  const reviews = flashcards ? data.reviews : data.reviews.filter((r) => r.kind !== "card")
  const [s, n, r] = [
    await write(Skill as never, upserts(data.skills, user.id)),
    await write(Note as never, upserts(notes, user.id)),
    await write(Review as never, upserts(reviews, user.id)),
  ]
  return json({ skills: s.written, notes: n.written, reviews: r.written, skipped: s.skipped + n.skipped + r.skipped })
})
