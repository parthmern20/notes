"use client"

import { api } from "./api"
import { cancelPdfUpload, clearCachedPdf } from "./pdf"

const LAST_ACCOUNT = "mnemo:last-account"

/**
 * What this browser keeps for an account — unsaved note drafts, the saved copy of its PDF — goes when
 * someone else signs in here, so a shared computer never shows one person's notes to another.
 */
async function forgetAccountData() {
  try {
    for (const key of Object.keys(localStorage)) if (/^mnemo:(draft|tracker-collapsed):/.test(key)) localStorage.removeItem(key)
  } catch {
    // Storage can be unavailable (private mode).
  }
  await clearCachedPdf().catch(() => {})
}

/** Call after signing in: clears the previous account's local data when it was someone else. */
export async function onSignedIn(username: string) {
  let last: string | null = null
  try {
    last = localStorage.getItem(LAST_ACCOUNT)
    localStorage.setItem(LAST_ACCOUNT, username)
  } catch {
    last = null
  }
  if (last !== username) await forgetAccountData()
}

export async function signOut() {
  cancelPdfUpload()
  try {
    await api.logout()
  } catch {
    // Signed out on the server already, or offline: the local part below still happens.
  }
  await forgetAccountData()
  window.location.assign("/login")
}
