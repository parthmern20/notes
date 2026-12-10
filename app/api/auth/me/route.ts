import { meDTO, readCookie, renewSession, requireSession, sessionCookie } from "@/lib/server/auth"
import { json, publicRoute } from "@/lib/server/http"

/** The signed-in account and its features. Asked on every page load, so it also keeps the session alive. */
export const GET = publicRoute(async (req) => {
  const session = await requireSession(req)
  const res = json(meDTO(session.user))
  if (await renewSession(session)) res.headers.append("set-cookie", sessionCookie(req, readCookie(req)!))
  res.headers.set("cache-control", "private, no-store")
  return res
})
