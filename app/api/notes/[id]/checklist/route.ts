import { HttpError, json, readJson, route, toObjectId, type IdContext } from "@/lib/server/http"
import { Note } from "@/lib/server/models"
import { noteDTO } from "@/lib/server/serialize"
import { checklistDoneSchema } from "@/lib/server/validators"

/** Ticks or unticks topics on an index tracker. Topics already in that state keep their completion date. */
export const PATCH = route<IdContext>(async (req, { params }, user) => {
  const { id } = await params
  const _id = toObjectId(id)
  const { ids, done } = await readJson(req, checklistDoneSchema)
  const { matchedCount } = await Note.updateOne(
    { _id, ownerId: user.id, kind: "tracker" },
    { $set: { "checklist.$[t].done": done, "checklist.$[t].doneAt": done ? new Date() : null } },
    { arrayFilters: [{ "t.id": { $in: ids }, "t.type": "topic", "t.done": { $ne: done } }] },
  )
  if (!matchedCount) throw new HttpError(404, "Tracker not found")
  const note = await Note.findOne({ _id, ownerId: user.id }).lean()
  if (!note) throw new HttpError(404, "Tracker not found")
  return json(noteDTO(note))
})
