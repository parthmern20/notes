"use client"

import { useRef, useState, type FormEvent } from "react"
import Link from "next/link"
import { useTheme } from "next-themes"
import { toast } from "sonner"
import { Bot, Database, Download, Keyboard, KeyRound, LogOut, Monitor, Moon, Palette, ShieldCheck, Sun, Upload, Users, Zap } from "lucide-react"
import { PASSWORD_MIN } from "@/lib/accounts"
import { api, errorMessage, revalidateNotesData, useFeatures, useMe, useMeta, useSkills } from "@/lib/client/api"
import { useMounted } from "@/lib/client/hooks"
import { signOut } from "@/lib/client/session"
import { APP_NAME } from "@/lib/config"
import type { BackupFile } from "@/lib/types"
import { usePreferences } from "@/components/providers"
import { Avatar } from "@/components/shell/account-menu"
import { useAppUI } from "@/components/shell/app-ui"
import { Button, buttonVariants } from "@/components/ui/button"
import { useConfirm } from "@/components/ui/confirm"
import { Switch } from "@/components/ui/overlays"
import { Badge, Card, CardHeader, Field, PageHeader } from "@/components/ui/primitives"
import { PasswordInput } from "@/components/ui/password-input"
import { Segmented } from "@/components/ui/segmented"

function Row({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="text-sm font-medium">{title}</div>
        {description && <div className="mt-0.5 text-[13px] text-fg-3">{description}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

/** Who's signed in, changing your password, signing out — and, for the admin, managing accounts. */
function AccountCard() {
  const { data: me } = useMe()
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [again, setAgain] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const change = async (e: FormEvent) => {
    e.preventDefault()
    if (next.length < PASSWORD_MIN) return setError(`Your new password needs at least ${PASSWORD_MIN} characters.`)
    if (next !== again) return setError("The new passwords don't match.")
    setSaving(true)
    setError(null)
    try {
      await api.changePassword(current, next)
      setCurrent("")
      setNext("")
      setAgain("")
      toast.success("Password changed", { description: "Your other devices were signed out." })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card id="account" className="scroll-mt-24">
      <CardHeader icon={<KeyRound />} title="Account" description="Your sign-in. Each account has its own private notes." />
      <div className="divide-y divide-border">
        <div className="flex flex-wrap items-center gap-3 px-5 py-4">
          {me ? <Avatar name={me.user.username} className="size-10 text-[15px]" /> : <span className="size-10 animate-pulse rounded-full bg-surface-2" />}
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">{me?.user.username ?? "…"}</div>
            <div className="text-[13px] text-fg-3">{me?.user.role === "admin" ? "Admin — manages accounts and has flashcards" : "User"}</div>
          </div>
          {me?.user.role === "admin" && (
            <Link href="/admin/users" className={buttonVariants({ size: "sm" })}>
              <Users /> Manage users
            </Link>
          )}
          <Button size="sm" variant="ghost" onClick={() => void signOut()}>
            <LogOut /> Sign out
          </Button>
        </div>
        <form onSubmit={change} noValidate className="grid gap-4 px-5 py-4">
          <div>
            <div className="text-sm font-medium">Change password</div>
            <div className="mt-0.5 text-[13px] text-fg-3">You stay signed in here; other devices are signed out.</div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Current password" htmlFor="pw-current">
              <PasswordInput id="pw-current" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
            </Field>
            <Field label="New password" htmlFor="pw-next">
              <PasswordInput id="pw-next" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
            </Field>
            <Field label="New password, again" htmlFor="pw-again">
              <PasswordInput id="pw-again" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
            </Field>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {error && (
              <p role="alert" className="mr-auto text-[13px] text-danger-ink">
                {error}
              </p>
            )}
            <Button type="submit" loading={saving} disabled={!current || !next || !again}>
              Change password
            </Button>
          </div>
        </form>
      </div>
    </Card>
  )
}

export function SettingsView() {
  const features = useFeatures()
  const { theme, setTheme } = useTheme()
  const mounted = useMounted()
  const { reduceMotion, setReduceMotion } = usePreferences()
  const { openShortcuts } = useAppUI()
  const { data: meta } = useMeta()
  const { data: skills } = useSkills()
  const confirm = useConfirm()
  const fileRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)

  const exportBackup = () => {
    window.location.href = "/api/backup"
    toast.success("Preparing your backup download…")
  }

  const importBackup = async (file?: File) => {
    if (!file) return
    try {
      const data = JSON.parse(await file.text()) as BackupFile
      if (data?.app !== "mnemo" || data.version !== 1) throw new Error("This isn't a Mnemo backup file.")
      const ok = await confirm({
        title: "Restore this backup?",
        description: `It contains ${data.skills.length} skills, ${data.notes.length} notes and ${data.reviews.length} reviews. Matching items are overwritten; nothing else is deleted.`,
        confirmLabel: "Restore",
      })
      if (!ok) return
      setImporting(true)
      const res = await api.importBackup(data)
      await revalidateNotesData()
      toast.success(`Restored ${res.skills} skills and ${res.notes} notes`, {
        description: res.skipped ? `${res.skipped} items were skipped: they belong to another account.` : undefined,
      })
    } catch (err) {
      toast.error(err instanceof SyntaxError ? "That file isn't valid JSON." : errorMessage(err))
    } finally {
      setImporting(false)
      if (fileRef.current) fileRef.current.value = ""
    }
  }

  return (
    <div className="mx-auto grid max-w-3xl gap-6">
      <PageHeader title="Settings" description={`Personalise ${APP_NAME} and keep your notes safe.`} />

      <AccountCard />

      <Card>
        <CardHeader icon={<Palette />} title="Appearance" />
        <div className="divide-y divide-border">
          <Row title="Theme" description="Follow your system or pick one.">
            {mounted && (
              <Segmented
                value={(theme as "light" | "dark" | "system") ?? "system"}
                onChange={setTheme}
                ariaLabel="Theme"
                options={[
                  { value: "light", label: "Light", icon: <Sun /> },
                  { value: "dark", label: "Dark", icon: <Moon /> },
                  { value: "system", label: "System", icon: <Monitor /> },
                ]}
              />
            )}
          </Row>
          <Row title="Reduce motion" description="Turns off animations and transitions. Your OS setting is respected automatically.">
            <Switch checked={reduceMotion} onCheckedChange={setReduceMotion} aria-label="Reduce motion" />
          </Row>
        </div>
      </Card>

      <Card>
        <CardHeader icon={<ShieldCheck />} title="Backup & restore" description="Your notes live in MongoDB. Keep a copy you control." />
        <div className="divide-y divide-border">
          <Row title="Export everything" description={`Downloads your skills, notes${features.flashcards ? ", flashcards" : ""} and review history as a JSON file.`}>
            <Button onClick={exportBackup}>
              <Download /> Download backup
            </Button>
          </Row>
          <Row title="Restore from backup" description="Upload a backup file exported from Mnemo.">
            <Button onClick={() => fileRef.current?.click()} loading={importing}>
              {!importing && <Upload />} Choose file
            </Button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => void importBackup(e.target.files?.[0])} />
          </Row>
        </div>
      </Card>

      <Card>
        <CardHeader icon={<Bot />} title="AI assistant" description={`Drafts key takeaways${features.flashcards ? " and flashcards" : ""} from your notes.`} />
        <div className="divide-y divide-border">
          <Row
            title="Status"
            description={
              meta?.ai
                ? `Using ${meta.aiModel}. Generation only runs when you click “Generate with AI”.`
                : features.admin
                  ? "Add ANTHROPIC_API_KEY to your .env file and restart the app to enable it."
                  : "Not set up on this server. Your admin can turn it on."
            }
          >
            {meta ? meta.ai ? <Badge tone="success">Enabled</Badge> : <Badge>Not configured</Badge> : null}
          </Row>
        </div>
      </Card>

      <Card>
        <CardHeader icon={<Database />} title="Data" />
        <div className="divide-y divide-border">
          {features.admin && (
            <Row title="Database" description="Set with MONGODB_URI and MONGODB_DB in .env. Every account's data is kept here, separately.">
              <code className="rounded-md bg-surface-2 px-2 py-1 font-mono text-xs">{meta?.database ?? "—"}</code>
            </Row>
          )}
          <Row title="Skills" description="Skills in your account.">
            <span className="text-sm font-semibold tabular-nums">{skills?.length ?? "—"}</span>
          </Row>
        </div>
      </Card>

      <Card>
        <CardHeader icon={<Zap />} title="Productivity" />
        <div className="divide-y divide-border">
          <Row title="Keyboard shortcuts" description="Ctrl K search, N new note, R revise, / for blocks in the editor.">
            <Button onClick={openShortcuts}>
              <Keyboard /> View shortcuts
            </Button>
          </Row>
        </div>
      </Card>
    </div>
  )
}
