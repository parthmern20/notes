import { NextResponse, type NextRequest } from "next/server"
import { SESSION_COOKIE } from "@/lib/accounts"

// Sends signed-out visitors to the sign-in page. This only looks for the session cookie (it runs on
// every page request, so no database lookups): the API checks the session itself on every request,
// so a stale cookie gets as far as an empty page that then redirects here.
export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl
  if (pathname === "/login" || req.cookies.has(SESSION_COOKIE)) return NextResponse.next()
  const login = new URL("/login", req.url)
  if (pathname !== "/") login.searchParams.set("next", pathname + search)
  return NextResponse.redirect(login)
}

export const config = {
  // Pages only: not the API (it answers 401 itself), Next.js assets, or files in public/.
  matcher: ["/((?!api/|_next/static|_next/image|pdfjs/|pdf-fonts/|icon\\.svg|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)"],
}
