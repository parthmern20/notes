"use client"

import { useRouter } from "next/navigation"
import { KeyRound, LogOut, ShieldCheck, Users } from "lucide-react"
import { useMe } from "@/lib/client/api"
import { signOut } from "@/lib/client/session"
import { cn } from "@/lib/utils"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/overlays"

/** A round initial for an account. */
export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,var(--primary),var(--accent-2))] text-[13px] font-semibold uppercase text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.25)]",
        className,
      )}
    >
      {name.slice(0, 1)}
    </span>
  )
}

/** The signed-in account in the top bar: account settings, user management (admin) and signing out. */
export function AccountMenu() {
  const router = useRouter()
  const { data: me } = useMe()
  if (!me) return <span className="size-9 shrink-0 animate-pulse rounded-full bg-surface-2" aria-hidden />
  const { username, role } = me.user
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="grid size-9 shrink-0 place-items-center rounded-full outline-none transition-transform focus-visible:ring-2 focus-visible:ring-[var(--ring)] active:scale-95"
        aria-label={`Account: ${username}`}
      >
        <Avatar name={username} />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-60">
        <div className="flex items-center gap-3 px-2 py-2">
          <Avatar name={username} className="size-9" />
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{username}</div>
            <div className="flex items-center gap-1 text-xs text-fg-3">
              {role === "admin" && <ShieldCheck className="size-3.5 text-primary-ink" />}
              {role === "admin" ? "Admin" : "User"}
            </div>
          </div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon={<KeyRound />} onSelect={() => router.push("/settings#account")}>
          Account &amp; password
        </DropdownMenuItem>
        {role === "admin" && (
          <DropdownMenuItem icon={<Users />} onSelect={() => router.push("/admin/users")}>
            Manage users
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem icon={<LogOut />} onSelect={() => void signOut()}>
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
