import { canUseFlashcards } from "@/lib/server/auth"
import { HttpError, json, readJson, route, toObjectId, type IdContext } from "@/lib/server/http"
import { Note, Skill, type NoteDoc } from "@/lib/server/models"
import { byLessonOrder, derivedFields, lastPosition, mergeFlashcards, normalizeChecklist, trackerDerivedFields } from "@/lib/server/notes"
import { noteDTO } from "@/lib/server/serialize"
import { noteUpdateSchema } from "@/lib/server/validators"
import type { NoteNeighbor, NoteResponse } from "@/lib/types"

export const GET = route<IdContext>(async (_req, { params }, user) => {
  const { id } = await params
  const _id = toObjectId(id)
  const note = await Note.findOne({ _id, ownerId: user.id }).lean()
  if (!note) throw new HttpError(404, "Note not found")
  // Previous / next follow the skill's lesson order. Lesson numbers count notes; trackers aren't lessons.
  const siblings = (
    await Note.find({ ownerId: user.id, skillId: note.skillId }, { kind: 1, title: 1, position: 1, createdAt: 1 }).lean()
  ).sort(byLessonOrder)
  const at = siblings.findIndex((n) => n._id.equals(_id))
  const lessons = siblings.filter((n) => n.kind !== "tracker")
  const number = lessons.findIndex((n) => n._id.equals(_id))
  const neighbor = (n?: (typeof siblings)[number]): NoteNeighbor | null => (n ? { id: String(n._id), title: n.title } : null)
  const body: NoteResponse = {
    note: noteDTO(note),
    prev: at > 0 ? neighbor(siblings[at - 1]) : null,
    next: at >= 0 ? neighbor(siblings[at + 1]) : null,
    lesson: number >= 0 ? { index: number + 1, total: lessons.length } : null,
  }
  return json(body)
})

export const PATCH = route<IdContext>(async (req, { params }, user) => {
  const { id } = await params
  const _id = toObjectId(id)
  const input = await readJson(req, noteUpdateSchema)
  const existing = await Note.findOne({ _id, ownerId: user.id }, { kind: 1, skillId: 1, checklist: 1, "flashcards._id": 1, "flashcards.srs": 1 }).lean<
    Pick<NoteDoc, "_id" | "kind" | "skillId" | "checklist" | "flashcards">
  >()
  if (!existing) throw new HttpError(404, "Note not found")

  const { flashcards, content, skillId, checklist, ...rest } = input
  const update: Record<string, unknown> = { ...rest }
  if (skillId) {
    const sid = toObjectId(skillId)
    if (!(await Skill.exists({ _id: sid, ownerId: user.id }))) throw new HttpError(400, "That skill no longer exists.")
    update.skillId = sid
    // A note moved to another skill becomes that skill's last lesson.
    if (!sid.equals(existing.skillId)) update.position = lastPosition()
  }
  if (existing.kind === "tracker") {
    // A tracker is edited through its topic list only.
    if (checklist) {
      const items = normalizeChecklist(checklist, existing.checklist)
      Object.assign(update, { checklist: items, ...trackerDerivedFields(items) })
    }
  } else {
    if (content) Object.assign(update, { content, ...derivedFields(content) })
    // Flashcards are the admin's feature; other accounts' notes never carry any.
    if (flashcards && canUseFlashcards(user)) update.flashcards = mergeFlashcards(flashcards, existing.flashcards)
  }

  const note = await Note.findOneAndUpdate({ _id, ownerId: user.id }, { $set: update }, { returnDocument: "after", runValidators: true }).lean()
  if (!note) throw new HttpError(404, "Note not found")
  return json(noteDTO(note))
})

export const DELETE = route<IdContext>(async (_req, { params }, user) => {
  const { id } = await params
  const deleted = await Note.findOneAndDelete({ _id: toObjectId(id), ownerId: user.id }).lean()
  if (!deleted) throw new HttpError(404, "Note not found")
  return json({ deleted: true })
})
