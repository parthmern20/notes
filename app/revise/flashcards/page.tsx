import { Suspense } from "react"
import type { Metadata } from "next"
import { FlashcardsGate } from "@/components/views/flashcards-gate"
import { FlashcardsSessionView } from "@/components/views/flashcards-session-view"

export const metadata: Metadata = { title: "Flashcards" }

export default function FlashcardsPage() {
  return (
    <Suspense>
      <FlashcardsGate>
        <FlashcardsSessionView />
      </FlashcardsGate>
    </Suspense>
  )
}
