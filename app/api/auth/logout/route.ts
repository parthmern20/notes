import { clearedSessionCookie, endSession } from "@/lib/server/auth"
import { json, publicRoute } from "@/lib/server/http"

/** Ends this browser's session. Works even if the session already expired. */
export const POST = publicRoute(async (req) => {
  await endSession(req)
  const res = json({ signedOut: true })
  res.headers.append("set-cookie", clearedSessionCookie(req))
  return res
})
