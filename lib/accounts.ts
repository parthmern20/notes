// Account rules shared by the sign-in and user forms (browser) and the API (server).

/** 3–32 characters: lowercase letters, digits, dot, dash or underscore, starting with a letter or digit. */
export const USERNAME_RULE = /^[a-z0-9][a-z0-9._-]{2,31}$/
export const USERNAME_HINT = "3–32 characters: lowercase letters, numbers, dot, dash or underscore."
export const PASSWORD_MIN = 6
export const PASSWORD_MAX = 128

export const normalizeUsername = (value: string) => value.trim().toLowerCase()

/** A random password that's easy to read out or type: no look-alike characters (0/O, 1/l/I). */
export function generatePassword(length = 12): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  const bytes = new Uint32Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("")
}

/** The session cookie (HttpOnly — the browser's scripts can't read it). */
export const SESSION_COOKIE = "mnemo_session"

/** Where to go after signing in: only paths on this site, never another one. */
export function safeNextPath(value: string | null | undefined): string {
  return value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") && !value.startsWith("/login") ? value : "/"
}
