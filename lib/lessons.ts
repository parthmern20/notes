import type { NoteKind } from "./types"

/** Lesson numbers (1-based) for a skill's notes in lesson order. Index trackers keep their place but aren't numbered. */
export function lessonNumbers(notes: readonly { id: string; kind: NoteKind }[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const n of notes) if (n.kind !== "tracker") out.set(n.id, out.size + 1)
  return out
}

/** "07" — two digits reads well in lists of up to 99 lessons. */
export const padLesson = (n: number) => String(n).padStart(2, "0")
