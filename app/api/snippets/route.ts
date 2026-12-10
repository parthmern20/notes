import { extractSnippets } from "@/lib/doc"
import { json, route, toObjectId } from "@/lib/server/http"
import { Note } from "@/lib/server/models"
import { byLessonOrder } from "@/lib/server/notes"
import type { SnippetDTO } from "@/lib/types"

// Every code block and terminal command in a skill — the data behind the cheat sheet, in lesson order.
export const GET = route(async (req, _ctx, user) => {
  const skillId = new URL(req.url).searchParams.get("skillId")
  const projection = { title: 1, content: 1, position: 1, createdAt: 1 }
  const notes = skillId
    ? (await Note.find({ ownerId: user.id, skillId: toObjectId(skillId) }, projection).limit(1000).lean()).sort(byLessonOrder)
    : await Note.find({ ownerId: user.id }, projection).sort({ createdAt: 1 }).limit(500).lean()
  const snippets: SnippetDTO[] = notes.flatMap((n) =>
    extractSnippets(n.content).map((s) => ({ noteId: String(n._id), noteTitle: n.title, ...s })),
  )
  return json(snippets)
})
