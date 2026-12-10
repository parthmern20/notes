import { endUserSessions, hashPassword } from "@/lib/server/auth"
import { HttpError, json, readJson, route, toObjectId, type IdContext } from "@/lib/server/http"
import { Note, Review, Session, Skill, User } from "@/lib/server/models"
import { deletePdf } from "@/lib/server/pdf"
import { userPasswordSchema } from "@/lib/server/validators"

async function findAccount(id: string) {
  const user = await User.findById(toObjectId(id), { username: 1, role: 1 }).lean()
  if (!user) throw new HttpError(404, "That account no longer exists.")
  return user
}

/** Sets a new password for an account and signs it out everywhere. */
export const PATCH = route<IdContext>(
  async (req, { params }) => {
    const { id } = await params
    const user = await findAccount(id)
    if (user.role === "admin") throw new HttpError(400, "Change the admin password in Settings → Account.")
    const { password } = await readJson(req, userPasswordSchema)
    await User.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(password) } })
    await endUserSessions(user._id)
    return json({ updated: true })
  },
  { auth: "admin" },
)

/** Deletes an account with everything in it: skills, notes, review history and PDF. */
export const DELETE = route<IdContext>(
  async (_req, { params }) => {
    const { id } = await params
    const user = await findAccount(id)
    if (user.role === "admin") throw new HttpError(400, "The admin account can't be deleted.")
    const owned = { ownerId: user._id }
    // Sign-in goes first, so nothing new is written while the data goes.
    await Promise.all([User.deleteOne({ _id: user._id }), Session.deleteMany({ userId: user._id })])
    const [notes] = await Promise.all([Note.deleteMany(owned), Skill.deleteMany(owned), Review.deleteMany(owned), deletePdf(user._id)])
    return json({ deleted: true, notes: notes.deletedCount })
  },
  { auth: "admin" },
)
