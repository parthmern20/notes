"use client"

import { useCallback, useRef } from "react"
import { toast } from "sonner"
import { api, errorMessage, lessonsQuery, revalidate, useNotes } from "@/lib/client/api"

/**
 * A skill's lessons in order, plus `move` to change that order. A move shows at once and saves in
 * the background; saves run one after another, so quick successive drags can't land out of order.
 */
export function useLessonOrder(skillId: string, enabled = true) {
  const query = useNotes(lessonsQuery(skillId), enabled)
  const { data: lessons, mutate } = query
  const queue = useRef<Promise<void>>(Promise.resolve())
  const current = useRef(lessons)
  current.current = lessons

  const move = useCallback(
    (ids: string[], moved?: { title: string; to: number }, { undo = true }: { undo?: boolean } = {}) => {
      const list = current.current ?? []
      const byId = new Map(list.map((n) => [n.id, n]))
      const previous = list.map((n) => n.id)
      const next = ids.flatMap((id) => byId.get(id) ?? [])
      current.current = next
      void mutate(next, { revalidate: false })
      queue.current = queue.current.then(async () => {
        try {
          await api.arrangeLessons(skillId, ids)
          // Open notes (Previous / Next, lesson numbers) and the cheat sheet follow the new order.
          void revalidate("/api/notes/", "/api/snippets")
        } catch (err) {
          toast.error(`Couldn't save the new order. ${errorMessage(err)}`)
          void mutate()
        }
      })
      if (moved && undo) {
        toast.success(`Moved “${moved.title}” to position ${moved.to + 1}`, {
          id: "lesson-order",
          description: "Lesson numbers, Previous / Next and PDF exports follow this order.",
          action: { label: "Undo", onClick: () => move(previous) },
        })
      }
    },
    [skillId, mutate],
  )

  return { ...query, lessons, move }
}
