import mongoose from "mongoose"
import { docStats, docToText, type DocNode } from "@/lib/doc"
import { DEFAULT_EASE } from "@/lib/srs"
import { CHECKLIST_ID, newChecklistId } from "@/lib/tracker"
import type { ChecklistItemInput, FlashcardInput } from "@/lib/types"
import type { ChecklistItemDoc, FlashcardDoc, SrsFields } from "./models"

/** Index trackers aren't revised: revision queues, due counts and mastery leave them out. */
export const NOT_TRACKER = { kind: { $ne: "tracker" } } as const

// ───────────── Lesson order ─────────────

interface Orderable {
  _id: unknown
  position?: number | null
  createdAt: Date
}

/**
 * A note's place in its skill's lesson order. Notes saved before lessons could be arranged have no
 * position and fall back to their creation time — the scale new notes get too — so until you arrange
 * a skill its lessons read in the order you wrote them.
 */
export function orderKey(n: Orderable): number {
  return typeof n.position === "number" ? n.position : new Date(n.createdAt).getTime()
}

export function byLessonOrder(a: Orderable, b: Orderable): number {
  return (
    orderKey(a) - orderKey(b) ||
    new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() ||
    String(a._id).localeCompare(String(b._id))
  )
}

/** The position that puts a note last in its skill: arranged lessons are numbered 0…n, so a timestamp always comes after them. */
export const lastPosition = () => Date.now()

export function freshSrs(now = new Date()): SrsFields {
  return { ease: DEFAULT_EASE, interval: 0, repetitions: 0, reviewCount: 0, lapses: 0, dueAt: now, lastReviewedAt: null, lastRating: null }
}

/** Fields derived from the document on every save: search text and content stats. */
export function derivedFields(content: DocNode) {
  const contentText = docToText(content)
  return { contentText, stats: docStats(content, contentText) }
}

/** Keeps each existing card's review history when the editor sends the card list back. */
export function mergeFlashcards(incoming: FlashcardInput[], existing: Pick<FlashcardDoc, "_id" | "srs">[] = []) {
  const byId = new Map(existing.map((c) => [String(c._id), c]))
  return incoming.map(({ id, question, answer }) => {
    const prev = id ? byId.get(id) : undefined
    return prev
      ? { _id: prev._id, question, answer, srs: prev.srs ?? freshSrs() }
      : { _id: new mongoose.Types.ObjectId(), question, answer, srs: freshSrs() }
  })
}

/** Search text for a tracker: its section and topic names. */
export function trackerDerivedFields(checklist: ChecklistItemDoc[]) {
  const contentText = checklist.map((i) => i.title).join("\n")
  return { contentText, stats: { words: contentText.split(/\s+/).filter(Boolean).length, readingMinutes: 1, codeBlocks: 0, commands: 0 } }
}

/**
 * Cleans the tracker list the editor sends: unique ids (new ones for new items), and completion
 * dates kept for topics that were already done — a topic just ticked is stamped `now`.
 */
export function normalizeChecklist(incoming: ChecklistItemInput[], existing: ChecklistItemDoc[] = [], now = new Date()): ChecklistItemDoc[] {
  const before = new Map(existing.map((i) => [i.id, i]))
  const seen = new Set<string>()
  return incoming.map((item) => {
    let id = item.id && CHECKLIST_ID.test(item.id) ? item.id : newChecklistId()
    while (seen.has(id)) id = newChecklistId()
    seen.add(id)
    const title = item.title.trim()
    if (item.type === "section") return { id, type: "section", title, done: false, doneAt: null }
    const prev = before.get(id)
    const done = Boolean(item.done)
    return { id, type: "topic", title, done, doneAt: done ? (prev?.done && prev.doneAt ? prev.doneAt : now) : null }
  })
}

// Lists only need a tracker's tick marks to show progress, not its topic names.
export const LIST_PROJECTION = {
  content: 0,
  "flashcards.question": 0,
  "flashcards.answer": 0,
  "flashcards.srs": 0,
  "checklist.id": 0,
  "checklist.title": 0,
  "checklist.doneAt": 0,
} as const
