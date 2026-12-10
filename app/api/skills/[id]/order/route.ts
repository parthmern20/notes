import { HttpError, json, readJson, route, toObjectId, type IdContext } from "@/lib/server/http"
import { Note, Skill } from "@/lib/server/models"
import { lessonOrderSchema } from "@/lib/server/validators"

/**
 * Saves a skill's lesson order: the listed notes are numbered 0, 1, 2… first to last. Arranging isn't
 * editing, so "updated" times stay put. A note left out (say, one written meanwhile) keeps its place at the end.
 */
export const PUT = route<IdContext>(async (req, { params }, user) => {
  const { id } = await params
  const skillId = toObjectId(id)
  const { ids } = await readJson(req, lessonOrderSchema)
  if (!(await Skill.exists({ _id: skillId, ownerId: user.id }))) throw new HttpError(404, "Skill not found")
  const { matchedCount } = await Note.bulkWrite(
    ids.map((noteId, position) => ({
      updateOne: { filter: { _id: toObjectId(noteId), ownerId: user.id, skillId }, update: { $set: { position } } },
    })),
    { ordered: false, timestamps: false },
  )
  return json({ arranged: matchedCount })
})
