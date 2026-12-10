"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { useSearchParams } from "next/navigation"
import { motion } from "motion/react"
import { ArrowRight, CircleAlert, LockKeyhole } from "lucide-react"
import { safeNextPath } from "@/lib/accounts"
import { ApiError, api, apiFetch, errorMessage, ME_KEY } from "@/lib/client/api"
import { onSignedIn } from "@/lib/client/session"
import { APP_NAME, APP_TAGLINE } from "@/lib/config"
import type { MeDTO } from "@/lib/types"
import { LogoMark, ThemeToggle } from "@/components/shell/brand"
import { Button } from "@/components/ui/button"
import { Field, Input } from "@/components/ui/primitives"
import { PasswordInput } from "@/components/ui/password-input"

export function LoginView() {
  const params = useSearchParams()
  const next = safeNextPath(params.get("next"))
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const passwordRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    document.title = `Sign in · ${APP_NAME}`
    // Already signed in (say, the sign-in page was bookmarked): go straight in.
    apiFetch<MeDTO>(ME_KEY)
      .then(() => window.location.replace(next))
      .catch(() => {})
  }, [next])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !password) {
      setError(!username.trim() ? "Enter your user ID." : "Enter your password.")
      return
    }
    setBusy(true)
    setError(null)
    try {
      const me = await api.login(username, password)
      await onSignedIn(me.user.username)
      // A full page load starts the app afresh for this account.
      window.location.assign(next)
    } catch (err) {
      setBusy(false)
      setPassword("")
      setError(err instanceof ApiError && err.status === 0 ? "Can't reach Mnemo. Check your connection and try again." : errorMessage(err))
      requestAnimationFrame(() => passwordRef.current?.focus())
    }
  }

  return (
    <div className="relative grid min-h-dvh place-items-center overflow-hidden px-4 py-10">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -left-40 -top-40 size-[520px] rounded-full bg-[radial-gradient(circle,color-mix(in_oklab,var(--primary)_22%,transparent),transparent_65%)] blur-2xl" />
        <div className="absolute -bottom-48 -right-32 size-[560px] rounded-full bg-[radial-gradient(circle,color-mix(in_oklab,var(--accent-2)_18%,transparent),transparent_65%)] blur-2xl" />
      </div>
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 240, damping: 24 }}
        className="relative w-full max-w-[400px]"
      >
        <div className="mb-7 flex flex-col items-center text-center">
          <LogoMark className="size-12 drop-shadow-[0_10px_24px_rgb(91_76_240/0.45)]" />
          <h1 className="mt-5 text-2xl font-semibold tracking-tight">Welcome to {APP_NAME}</h1>
          <p className="mt-1 text-sm text-fg-3">{APP_TAGLINE}. Sign in to your notes.</p>
        </div>

        <form onSubmit={submit} noValidate className="grid gap-4 rounded-2xl border border-border bg-surface p-6 shadow-pop">
          <Field label="User ID" htmlFor="login-id">
            <Input
              id="login-id"
              name="username"
              autoComplete="username"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="h-10"
              aria-invalid={Boolean(error) || undefined}
            />
          </Field>
          <Field label="Password" htmlFor="login-password">
            <PasswordInput
              id="login-password"
              name="password"
              ref={passwordRef}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-10"
              aria-invalid={Boolean(error) || undefined}
            />
          </Field>
          {error && (
            <motion.p
              role="alert"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-start gap-2 rounded-xl border border-[color-mix(in_oklab,var(--danger)_30%,transparent)] bg-[color-mix(in_oklab,var(--danger)_8%,transparent)] px-3 py-2.5 text-[13px] text-danger-ink"
            >
              <CircleAlert className="mt-px size-4 shrink-0" />
              {error}
            </motion.p>
          )}
          <Button type="submit" variant="primary" size="lg" loading={busy} className="mt-1 w-full">
            Sign in {!busy && <ArrowRight />}
          </Button>
        </form>

        <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-xs text-fg-3">
          <LockKeyhole className="size-3.5" /> No account yet? Ask your admin to create one for you.
        </p>
      </motion.div>
    </div>
  )
}
