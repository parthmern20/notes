import { HttpError, json, readJson, route, toObjectId, type IdContext } from "@/lib/server/http"
import { Note, Skill } from "@/lib/server/models"
import { computeSkillStats, skillDTO } from "@/lib/server/serialize"
import { skillUpdateSchema } from "@/lib/server/validators"
import { escapeRegex } from "@/lib/utils"

const STATS_FIELDS = { kind: 1, skillId: 1, srs: 1, updatedAt: 1, "flashcards.srs.dueAt": 1 }

export const GET = route<IdContext>(async (_req, { params }, user) => {
  const { id } = await params
  const _id = toObjectId(id)
  const skill = await Skill.findOne({ _id, ownerId: user.id }).lean()
  if (!skill) throw new HttpError(404, "Skill not found")
  const notes = await Note.find({ ownerId: user.id, skillId: _id }, STATS_FIELDS).lean()
  return json(skillDTO(skill, computeSkillStats(notes).get(id)))
})

export const PATCH = route<IdContext>(async (req, { params }, user) => {
  const { id } = await params
  const _id = toObjectId(id)
  const input = await readJson(req, skillUpdateSchema)
  if (input.name) {
    const duplicate = await Skill.exists({ ownerId: user.id, _id: { $ne: _id }, name: new RegExp(`^${escapeRegex(input.name)}$`, "i") })
    if (duplicate) throw new HttpError(409, `You already have a skill named “${input.name}”.`)
  }
  const skill = await Skill.findOneAndUpdate({ _id, ownerId: user.id }, { $set: input }, { returnDocument: "after", runValidators: true }).lean()
  if (!skill) throw new HttpError(404, "Skill not found")
  const notes = await Note.find({ ownerId: user.id, skillId: _id }, STATS_FIELDS).lean()
  return json(skillDTO(skill, computeSkillStats(notes).get(id)))
})

// Deleting a skill removes its notes; review history is kept so streaks and activity stay intact.
export const DELETE = route<IdContext>(async (_req, { params }, user) => {
  const { id } = await params
  const _id = toObjectId(id)
  const skill = await Skill.findOneAndDelete({ _id, ownerId: user.id }).lean()
  if (!skill) throw new HttpError(404, "Skill not found")
  const { deletedCount } = await Note.deleteMany({ ownerId: user.id, skillId: _id })
  return json({ deleted: true, notes: deletedCount })
})
