import { z } from "zod"
import { PASSWORD_MAX, PASSWORD_MIN, USERNAME_HINT, USERNAME_RULE } from "@/lib/accounts"
import type { DocNode } from "@/lib/doc"
import { SKILL_COLORS, SKILL_ICON_KEYS, type SkillColor } from "@/lib/skill-meta"
import { TRACKER_MAX_ITEMS, TRACKER_TITLE_MAX } from "@/lib/tracker"
import { normalizeTag } from "@/lib/utils"

const objectIdString = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id")

const docSchema = z.custom<DocNode>(
  (v) => !!v && typeof v === "object" && (v as DocNode).type === "doc" && Array.isArray((v as DocNode).content),
  "Content must be a rich-text document",
)

const tagsSchema = z
  .array(z.string().max(64))
  .max(40)
  .transform((tags) => [...new Set(tags.map(normalizeTag).filter(Boolean))].slice(0, 20))

const flashcardsSchema = z
  .array(
    z.object({
      id: z.string().max(64).optional(),
      question: z.string().trim().min(1, "Every flashcard needs a question").max(500),
      answer: z.string().trim().min(1, "Every flashcard needs an answer").max(3000),
    }),
  )
  .max(200)

// Ids that don't look like ours are replaced on save (see normalizeChecklist).
const checklistSchema = z
  .array(
    z.object({
      id: z.string().max(40).optional(),
      type: z.enum(["section", "topic"]),
      title: z.string().trim().min(1, "Every topic and section needs a name").max(TRACKER_TITLE_MAX),
      done: z.boolean().optional(),
    }),
  )
  .max(TRACKER_MAX_ITEMS, `A tracker can hold up to ${TRACKER_MAX_ITEMS.toLocaleString("en")} topics`)

const noteFields = {
  skillId: objectIdString,
  title: z.string().trim().min(1, "Give your note a title").max(160),
  content: docSchema,
  summary: z.string().max(4000),
  tags: tagsSchema,
  difficulty: z.enum(["easy", "medium", "hard"]),
  important: z.boolean(),
  source: z.string().trim().max(500),
  flashcards: flashcardsSchema,
  checklist: checklistSchema,
}

export const noteCreateSchema = z.object({
  ...noteFields,
  kind: z.enum(["note", "tracker"]).default("note"),
  checklist: noteFields.checklist.default([]),
  summary: noteFields.summary.default(""),
  tags: noteFields.tags.default([]),
  difficulty: noteFields.difficulty.default("medium"),
  important: noteFields.important.default(false),
  source: noteFields.source.default(""),
  flashcards: noteFields.flashcards.default([]),
})

// No defaults here: a PATCH must only touch the fields it sends.
export const noteUpdateSchema = z.object({
  skillId: noteFields.skillId.optional(),
  title: noteFields.title.optional(),
  content: noteFields.content.optional(),
  summary: noteFields.summary.optional(),
  tags: noteFields.tags.optional(),
  difficulty: noteFields.difficulty.optional(),
  important: noteFields.important.optional(),
  source: noteFields.source.optional(),
  flashcards: noteFields.flashcards.optional(),
  checklist: noteFields.checklist.optional(),
})

/** Ticks or unticks tracker topics by id. */
export const checklistDoneSchema = z.object({
  ids: z.array(z.string().min(1).max(40)).min(1).max(TRACKER_MAX_ITEMS),
  done: z.boolean(),
})

/** A skill's lessons, first to last. */
export const lessonOrderSchema = z.object({
  ids: z
    .array(objectIdString)
    .min(1)
    .max(5000)
    .refine((ids) => new Set(ids).size === ids.length, "Each lesson can appear only once"),
})

const colorEnum = z.enum(Object.keys(SKILL_COLORS) as [SkillColor, ...SkillColor[]])
const iconEnum = z.enum(SKILL_ICON_KEYS)

export const skillCreateSchema = z.object({
  name: z.string().trim().min(1, "Name your skill").max(60),
  description: z.string().trim().max(280).default(""),
  color: colorEnum,
  icon: iconEnum,
})

export const skillUpdateSchema = z.object({
  name: z.string().trim().min(1, "Name your skill").max(60).optional(),
  description: z.string().trim().max(280).optional(),
  color: colorEnum.optional(),
  icon: iconEnum.optional(),
})

export const reviewSchema = z.object({
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  durationMs: z.number().int().min(0).max(3_600_000).default(0),
})

export const aiSchema = z.object({
  task: z.enum(["takeaways", "flashcards"]),
  title: z.string().max(160).default(""),
  markdown: z.string().trim().min(20, "Write a bit more before generating").max(120_000),
})

// Size limits are checked in lib/server/pdf.ts so the messages read well.
export const pdfUploadSchema = z.object({
  name: z.string().max(1000).default("document.pdf"),
  size: z.number().int().min(0),
})

export const pdfProgressSchema = z.object({
  id: objectIdString,
  page: z.number().int().min(1).max(100_000).optional(),
  pages: z.number().int().min(1).max(100_000).optional(),
})

export const backupSchema = z.object({
  app: z.literal("mnemo"),
  version: z.literal(1),
  skills: z.array(z.record(z.string(), z.unknown())).max(5_000),
  notes: z.array(z.record(z.string(), z.unknown())).max(50_000),
  reviews: z.array(z.record(z.string(), z.unknown())).max(500_000).default([]),
})

// ───────────── Accounts ─────────────

const username = z.string().trim().toLowerCase().regex(USERNAME_RULE, `User IDs are ${USERNAME_HINT}`)
const password = z
  .string()
  .min(PASSWORD_MIN, `Passwords need at least ${PASSWORD_MIN} characters.`)
  .max(PASSWORD_MAX, `Passwords can be up to ${PASSWORD_MAX} characters.`)

export const loginSchema = z.object({
  username: z.string().trim().min(1, "Enter your user ID").max(64),
  password: z.string().min(1, "Enter your password").max(PASSWORD_MAX),
})

export const passwordChangeSchema = z.object({
  current: z.string().min(1, "Enter your current password").max(PASSWORD_MAX),
  next: password,
})

export const userCreateSchema = z.object({ username, password })

export const userPasswordSchema = z.object({ password })
