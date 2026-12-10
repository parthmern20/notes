"use client"

import { useEffect, useState, type FormEvent } from "react"
import { format, formatDistanceToNowStrict } from "date-fns"
import { toast } from "sonner"
import { BookOpen, Ellipsis, KeyRound, Layers, ShieldCheck, ShieldX, Sparkles, Trash, UserPlus, Users } from "lucide-react"
import { generatePassword, normalizeUsername, PASSWORD_MIN, USERNAME_HINT, USERNAME_RULE } from "@/lib/accounts"
import { api, errorMessage, revalidate, useFeatures, useUsers, USERS_KEY } from "@/lib/client/api"
import type { UserAdminDTO } from "@/lib/types"
import { plural } from "@/lib/utils"
import { Stagger, StaggerItem } from "@/components/motion/motion"
import { Avatar } from "@/components/shell/account-menu"
import { Button, buttonVariants } from "@/components/ui/button"
import { useConfirm } from "@/components/ui/confirm"
import { CopyButton } from "@/components/ui/copy-button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/overlays"
import { Badge, Card, EmptyState, Field, Input, PageHeader, Skeleton } from "@/components/ui/primitives"
import { PasswordInput } from "@/components/ui/password-input"
import { ErrorState } from "@/components/ui/states"

/** The sign-in details to pass on to the person, ready to paste into a message. */
function SignInDetails({ username, password }: { username: string; password: string }) {
  const url = typeof window === "undefined" ? "" : `${window.location.origin}/login`
  const text = `Your Mnemo account\nSign in at: ${url}\nUser ID: ${username}\nPassword: ${password}`
  return (
    <div className="grid gap-3">
      <div className="rounded-xl border border-border bg-surface-2 p-4 font-mono text-[13px] leading-relaxed">
        <div>
          <span className="text-fg-3">Sign in at </span>
          {url}
        </div>
        <div>
          <span className="text-fg-3">User ID    </span>
          <span className="font-semibold">{username}</span>
        </div>
        <div>
          <span className="text-fg-3">Password   </span>
          <span className="font-semibold">{password}</span>
        </div>
      </div>
      <CopyButton text={text} label="Copy sign-in details" className={buttonVariants({ variant: "secondary", className: "h-9 justify-center" })} />
      <p className="text-xs leading-relaxed text-fg-3">Share these privately. This is the only time the password is shown — they can change it later in Settings.</p>
    </div>
  )
}

function PasswordField({ id, value, onChange, autoFocus }: { id: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <Field label="Password" htmlFor={id} hint={`At least ${PASSWORD_MIN} characters.`}>
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <PasswordInput id={id} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="new-password" autoFocus={autoFocus} />
        </div>
        <Button type="button" onClick={() => onChange(generatePassword())} title="Make a random password">
          <Sparkles /> Generate
        </Button>
      </div>
    </Field>
  )
}

function CreateUserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<{ username: string; password: string } | null>(null)

  useEffect(() => {
    if (open) {
      setUsername("")
      setPassword(generatePassword())
      setError(null)
      setCreated(null)
    }
  }, [open])

  const id = normalizeUsername(username)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!USERNAME_RULE.test(id)) return setError(`User IDs are ${USERNAME_HINT}`)
    if (password.length < PASSWORD_MIN) return setError(`Passwords need at least ${PASSWORD_MIN} characters.`)
    setBusy(true)
    setError(null)
    try {
      const user = await api.createUser(id, password)
      setCreated({ username: user.username, password })
      void revalidate(USERS_KEY)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        {created ? (
          <>
            <DialogHeader icon={<ShieldCheck />} title={`${created.username} can sign in now`} description="Their account is empty and private to them: their own skills, notes and PDF." />
            <SignInDetails {...created} />
            <DialogFooter>
              <Button variant="primary" onClick={() => onOpenChange(false)}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <DialogHeader icon={<UserPlus />} title="Add a user" description="Choose the user ID and password they'll sign in with." />
            <div className="grid gap-4">
              <Field label="User ID" htmlFor="new-user-id" hint={USERNAME_HINT}>
                <Input
                  id="new-user-id"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. priya"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  autoFocus
                />
              </Field>
              <PasswordField id="new-user-password" value={password} onChange={setPassword} />
              {error && (
                <p role="alert" className="text-[13px] text-danger-ink">
                  {error}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={busy}>
                <UserPlus /> Create account
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function ResetPasswordDialog({ user, onOpenChange }: { user: UserAdminDTO | null; onOpenChange: (open: boolean) => void }) {
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ username: string; password: string } | null>(null)

  useEffect(() => {
    if (user) {
      setPassword(generatePassword())
      setError(null)
      setDone(null)
    }
  }, [user])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!user) return
    if (password.length < PASSWORD_MIN) return setError(`Passwords need at least ${PASSWORD_MIN} characters.`)
    setBusy(true)
    setError(null)
    try {
      await api.setUserPassword(user.id, password)
      setDone({ username: user.username, password })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={Boolean(user)} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        {done ? (
          <>
            <DialogHeader icon={<KeyRound />} title="Password changed" description={`${done.username} was signed out everywhere and can sign in with the new password.`} />
            <SignInDetails {...done} />
            <DialogFooter>
              <Button variant="primary" onClick={() => onOpenChange(false)}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <DialogHeader icon={<KeyRound />} title={`New password for ${user?.username ?? ""}`} description="They'll be signed out on every device and need the new password to sign in." />
            <PasswordField id="reset-password" value={password} onChange={setPassword} autoFocus />
            {error && (
              <p role="alert" className="mt-3 text-[13px] text-danger-ink">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={busy}>
                Set password
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function UserRow({ user, onReset, onDelete }: { user: UserAdminDTO; onReset: () => void; onDelete: () => void }) {
  const admin = user.role === "admin"
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 sm:px-5">
      <Avatar name={user.username} className="size-10 text-[15px]" />
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate font-semibold">{user.username}</span>
          {admin ? (
            <Badge tone="primary">
              <ShieldCheck className="size-3" /> Admin
            </Badge>
          ) : (
            <Badge>User</Badge>
          )}
          {user.you && <span className="text-xs text-fg-3">(you)</span>}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-3 [&_svg]:size-3.5">
          <span className="inline-flex items-center gap-1">
            <BookOpen /> {plural(user.notes, "note")}
          </span>
          <span className="inline-flex items-center gap-1">
            <Layers /> {plural(user.skills, "skill")}
          </span>
          <span>{user.lastLoginAt ? `Signed in ${formatDistanceToNowStrict(new Date(user.lastLoginAt), { addSuffix: true })}` : "Hasn't signed in yet"}</span>
          <span className="max-sm:hidden">Added {format(new Date(user.createdAt), "d MMM yyyy")}</span>
        </div>
      </div>
      {!admin && (
        <div className="flex items-center gap-1.5">
          <Button size="sm" onClick={onReset}>
            <KeyRound /> Reset password
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger className={buttonVariants({ variant: "ghost", size: "icon-sm" })} aria-label={`More for ${user.username}`}>
              <Ellipsis />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem icon={<Trash />} tone="danger" onSelect={onDelete}>
                Delete account
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  )
}

/** The admin's list of accounts: add people, reset their passwords, remove them. */
export function UsersView() {
  const features = useFeatures()
  const { data: users, error, mutate } = useUsers(features.admin)
  const confirm = useConfirm()
  const [creating, setCreating] = useState(false)
  const [resetting, setResetting] = useState<UserAdminDTO | null>(null)

  useEffect(() => {
    document.title = "Users · Mnemo"
  }, [])

  if (features.ready && !features.admin) {
    return <EmptyState icon={<ShieldX />} title="Only the admin manages accounts" description="Ask your admin if you need another account or a new password." />
  }

  const remove = async (user: UserAdminDTO) => {
    const ok = await confirm({
      title: `Delete ${user.username}'s account?`,
      description: `This deletes ${plural(user.skills, "skill")}, ${plural(user.notes, "note")}, their review history and PDF for good. They're signed out straight away.`,
      confirmLabel: "Delete account",
      tone: "danger",
    })
    if (!ok) return
    try {
      await api.deleteUser(user.id)
      toast.success(`${user.username}'s account was deleted`)
      void mutate()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const others = users?.filter((u) => u.role !== "admin").length ?? 0

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Users"
        description="Give other people their own sign-in. Each account keeps its own private skills, notes and PDF; flashcards stay with the admin."
        actions={
          <Button variant="primary" onClick={() => setCreating(true)} disabled={!features.admin}>
            <UserPlus /> Add user
          </Button>
        }
      />

      {error && !users ? (
        <ErrorState error={error} onRetry={() => mutate()} title="Couldn't load the accounts" />
      ) : !users ? (
        <Skeleton className="h-40 rounded-2xl" />
      ) : (
        <Card className="overflow-hidden p-0">
          <Stagger className="divide-y divide-border">
            {users.map((u) => (
              <StaggerItem key={u.id}>
                <UserRow user={u} onReset={() => setResetting(u)} onDelete={() => void remove(u)} />
              </StaggerItem>
            ))}
          </Stagger>
          {others === 0 && (
            <div className="flex flex-col items-center gap-2 border-t border-border px-6 py-8 text-center">
              <Users className="size-6 text-fg-3" />
              <p className="text-sm font-medium">No other users yet</p>
              <p className="max-w-sm text-[13px] text-fg-3">Add someone and they get their own empty space for notes — they can't see yours, and you don't see theirs.</p>
            </div>
          )}
        </Card>
      )}

      <CreateUserDialog open={creating} onOpenChange={setCreating} />
      <ResetPasswordDialog user={resetting} onOpenChange={(open) => !open && setResetting(null)} />
    </div>
  )
}
