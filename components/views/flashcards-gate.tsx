"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { Repeat, ZapOff } from "lucide-react"
import { useFeatures } from "@/lib/client/api"
import { buttonVariants } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/primitives"

/** Flashcards are the admin's feature; other accounts get a pointer to note revision instead. */
export function FlashcardsGate({ children }: { children: ReactNode }) {
  const { ready, flashcards } = useFeatures()
  if (!ready) return null
  if (flashcards) return <>{children}</>
  return (
    <div className="grid min-h-dvh place-items-center px-4">
      <EmptyState
        icon={<ZapOff />}
        title="Flashcards aren't part of your account"
        description="Revise your notes instead — spaced repetition brings each one back right before you'd forget it."
        action={
          <Link href="/revise" className={buttonVariants({ variant: "primary" })}>
            <Repeat /> Go to Revise
          </Link>
        }
      />
    </div>
  )
}
