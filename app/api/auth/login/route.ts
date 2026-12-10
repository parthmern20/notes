import { normalizeUsername } from "@/lib/accounts"
import {
  assertLoginAllowed,
  burnPasswordCheck,
  clearFailedLogins,
  createSession,
  ensureAccounts,
  meDTO,
  recordFailedLogin,
  sessionCookie,
  verifyPassword,
} from "@/lib/server/auth"
import { HttpError, json, publicRoute, readJson } from "@/lib/server/http"
import { User } from "@/lib/server/models"
import { loginSchema } from "@/lib/server/validators"

/** Signs in with user ID and password and sets the session cookie. */
export const POST = publicRoute(async (req) => {
  const input = await readJson(req, loginSchema)
  await ensureAccounts()
  const username = normalizeUsername(input.username)
  await assertLoginAllowed(username, req)
  const user = await User.findOne({ username }, { username: 1, role: 1, passwordHash: 1 }).lean()
  let ok = false
  if (user) ok = await verifyPassword(input.password, user.passwordHash)
  else await burnPasswordCheck(input.password)
  if (!user || !ok) {
    await recordFailedLogin(username, req)
    throw new HttpError(401, "That user ID and password don't match.")
  }
  await clearFailedLogins(username, req)
  const token = await createSession(user._id, req)
  await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } }, { timestamps: false })
  const res = json(meDTO({ id: user._id, username: user.username, role: user.role }))
  res.headers.append("set-cookie", sessionCookie(req, token))
  return res
})
