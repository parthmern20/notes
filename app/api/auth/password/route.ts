import { endUserSessions, hashPassword, requireSession, verifyPassword } from "@/lib/server/auth"
import { HttpError, json, publicRoute, readJson } from "@/lib/server/http"
import { User } from "@/lib/server/models"
import { passwordChangeSchema } from "@/lib/server/validators"

/** Changes your own password. Your other devices are signed out; this one stays signed in. */
export const POST = publicRoute(async (req) => {
  const session = await requireSession(req)
  const { current, next } = await readJson(req, passwordChangeSchema)
  const user = await User.findById(session.user.id, { passwordHash: 1 }).lean()
  if (!user || !(await verifyPassword(current, user.passwordHash))) throw new HttpError(400, "Your current password isn't right.")
  if (current === next) throw new HttpError(400, "Choose a new password, different from the current one.")
  await User.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(next) } })
  await endUserSessions(user._id, session.tokenHash)
  return json({ changed: true })
})
