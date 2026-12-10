import { EMPTY_DOC } from "@/lib/doc"
import { canUseFlashcards } from "@/lib/server/auth"
import { HttpError, json, readJson, route, toObjectId } from "@/lib/server/http"
import { Note, Skill } from "@/lib/server/models"
import {
  byLessonOrder,
  derivedFields,
  freshSrs,
  lastPosition,
  LIST_PROJECTION,
  mergeFlashcards,
  normalizeChecklist,
  NOT_TRACKER,
  trackerDerivedFields,
} from "@/lib/server/notes"
import { noteDTO, noteSummaryDTO } from "@/lib/server/serialize"
import { noteCreateSchema } from "@/lib/server/validators"
import { escapeRegex, normalizeTag } from "@/lib/utils"

const SORTS: Record<string, Record<string, 1 | -1>> = {
  updated: { updatedAt: -1 },
  created: { createdAt: -1 },
  title: { title: 1 },
  due: { "srs.dueAt": 1 },
  mastery: { "srs.interval": 1, "srs.reviewCount": 1 },
}

const MASTERY_FILTERS: Record<string, Record<string, unknown>> = {
  new: { "srs.reviewCount": 0 },
  learning: { "srs.reviewCount": { $gt: 0 }, "srs.interval": { $lt: 7 } },
  familiar: { "srs.reviewCount": { $gt: 0 }, "srs.interval": { $gte: 7, $lt: 21 } },
  mastered: { "srs.reviewCount": { $gt: 0 }, "srs.interval": { $gte: 21 } },
}

export const GET = route(async (req, _ctx, user) => {
  const p = new URL(req.url).searchParams
  const filter: Record<string, unknown> = { ownerId: user.id }

  const skillId = p.get("skillId")
  if (skillId) filter.skillId = toObjectId(skillId)
  const q = p.get("q")?.trim()
  if (q) {
    const rx = new RegExp(escapeRegex(q.slice(0, 100)), "i")
    filter.$or = [{ title: rx }, { tags: rx }, { summary: rx }, { contentText: rx }]
  }
  const tag = p.get("tag")
  if (tag) filter.tags = normalizeTag(tag)
  if (p.get("important") === "1") filter.important = true
  const kind = p.get("kind")
  if (kind === "tracker") filter.kind = "tracker"
  else if (kind === "note") Object.assign(filter, NOT_TRACKER)
  if (p.get("due") === "1") filter["srs.dueAt"] = { $lte: new Date() }
  const mastery = p.get("mastery")
  if (mastery && MASTERY_FILTERS[mastery]) Object.assign(filter, MASTERY_FILTERS[mastery])

  const sortKey = p.get("sort") ?? "updated"
  // Due dates and mastery only mean something for notes you revise.
  if (p.get("due") === "1" || (mastery && MASTERY_FILTERS[mastery]) || sortKey === "due" || sortKey === "mastery") {
    if (kind === "tracker") return json([])
    Object.assign(filter, NOT_TRACKER)
  }
  const limit = Math.min(500, Math.max(1, Number(p.get("limit")) || 300))

  // Lesson order falls back to creation time for notes never arranged, so it's sorted here, not by the database.
  if (sortKey === "order") {
    const notes = await Note.find(filter, LIST_PROJECTION).limit(5000).lean()
    return json(notes.sort(byLessonOrder).slice(0, limit).map(noteSummaryDTO))
  }

  let query = Note.find(filter, LIST_PROJECTION)
    .sort(SORTS[sortKey] ?? SORTS.updated)
    .limit(limit)
  if (sortKey === "title") query = query.collation({ locale: "en", strength: 2 })
  const notes = await query.lean()
  return json(notes.map(noteSummaryDTO))
})

export const POST = route(async (req, _ctx, user) => {
  const input = await readJson(req, noteCreateSchema)
  const skillId = toObjectId(input.skillId)
  if (!(await Skill.exists({ _id: skillId, ownerId: user.id }))) throw new HttpError(400, "Choose a skill for this note.")
  const checklist = input.kind === "tracker" ? normalizeChecklist(input.checklist) : []
  // A tracker is its topic list: no rich content, takeaways or flashcards. Only the admin keeps flashcards.
  const flashcards = canUseFlashcards(user) ? mergeFlashcards(input.flashcards) : []
  const fields =
    input.kind === "tracker"
      ? { content: EMPTY_DOC, summary: "", flashcards: [], checklist, ...trackerDerivedFields(checklist) }
      : { ...derivedFields(input.content), flashcards, checklist }
  const note = await Note.create({ ...input, ownerId: user.id, skillId, ...fields, position: lastPosition(), srs: freshSrs() })
  return json(noteDTO(note.toObject()), { status: 201 })
})
