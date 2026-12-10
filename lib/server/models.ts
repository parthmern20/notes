import mongoose, { Schema, type Model, type Types } from "mongoose"
import type { DocNode } from "@/lib/doc"
import type { ChecklistItemType, Difficulty, NoteKind } from "@/lib/types"
import { DEFAULT_EASE } from "@/lib/srs"

export interface SrsFields {
  ease: number
  interval: number
  repetitions: number
  reviewCount: number
  lapses: number
  dueAt: Date
  lastReviewedAt: Date | null
  lastRating: number | null
}

export type Role = "admin" | "user"

export interface UserDoc {
  _id: Types.ObjectId
  /** The ID people sign in with: lowercase letters, digits, dot, dash or underscore. */
  username: string
  /** scrypt hash (see lib/server/auth.ts); passwords are never stored. */
  passwordHash: string
  role: Role
  lastLoginAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface SessionDoc {
  _id: Types.ObjectId
  /** SHA-256 of the cookie's random token, so a leaked database can't be used to sign in. */
  tokenHash: string
  userId: Types.ObjectId
  expiresAt: Date
  userAgent: string
  createdAt: Date
}

export interface LoginAttemptDoc {
  /** A hash of user ID + client address. */
  _id: string
  count: number
  expiresAt: Date
}

export interface SkillDoc {
  _id: Types.ObjectId
  /** The account the skill belongs to. Every query is scoped to it. */
  ownerId: Types.ObjectId
  name: string
  description: string
  color: string
  icon: string
  order: number
  createdAt: Date
  updatedAt: Date
}

export interface FlashcardDoc {
  _id: Types.ObjectId
  question: string
  answer: string
  srs: SrsFields
}

export interface ChecklistItemDoc {
  id: string
  type: ChecklistItemType
  title: string
  done: boolean
  doneAt: Date | null
}

export interface NoteDoc {
  _id: Types.ObjectId
  ownerId: Types.ObjectId
  /** Missing on notes written before trackers existed, which are all regular notes. */
  kind: NoteKind
  skillId: Types.ObjectId
  /**
   * The note's place in its skill's lesson order (ascending). A new note gets its creation time, which
   * puts it last; arranging the lessons renumbers them 0, 1, 2… Missing on older notes (see `orderKey`).
   */
  position?: number
  title: string
  content: DocNode
  contentText: string
  summary: string
  tags: string[]
  difficulty: Difficulty
  important: boolean
  source: string
  flashcards: FlashcardDoc[]
  /** Index trackers only. */
  checklist: ChecklistItemDoc[]
  stats: { words: number; readingMinutes: number; codeBlocks: number; commands: number }
  srs: SrsFields
  createdAt: Date
  updatedAt: Date
}

export interface ReviewDoc {
  _id: Types.ObjectId
  ownerId: Types.ObjectId
  noteId: Types.ObjectId
  skillId: Types.ObjectId
  cardId: Types.ObjectId | null
  kind: "note" | "card"
  rating: number
  durationMs: number
  intervalBefore: number
  intervalAfter: number
  reviewedAt: Date
}

const srsSchema = new Schema<SrsFields>(
  {
    ease: { type: Number, default: DEFAULT_EASE },
    interval: { type: Number, default: 0 },
    repetitions: { type: Number, default: 0 },
    reviewCount: { type: Number, default: 0 },
    lapses: { type: Number, default: 0 },
    dueAt: { type: Date, default: () => new Date() },
    lastReviewedAt: { type: Date, default: null },
    lastRating: { type: Number, default: null },
  },
  { _id: false },
)

const userSchema = new Schema<UserDoc>(
  {
    username: { type: String, required: true, unique: true, trim: true, lowercase: true, minlength: 3, maxlength: 32 },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ["admin", "user"], default: "user" },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true },
)

const sessionSchema = new Schema<SessionDoc>(
  {
    tokenHash: { type: String, required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, required: true, index: true },
    expiresAt: { type: Date, required: true },
    userAgent: { type: String, default: "", maxlength: 300 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
)
// MongoDB deletes expired sessions by itself.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

const loginAttemptSchema = new Schema<LoginAttemptDoc>(
  {
    _id: { type: String, required: true },
    count: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
)
loginAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

const owner = { type: Schema.Types.ObjectId, ref: "User", required: true, index: true }

const skillSchema = new Schema<SkillDoc>(
  {
    ownerId: owner,
    name: { type: String, required: true, trim: true, maxlength: 60 },
    description: { type: String, default: "", trim: true, maxlength: 280 },
    color: { type: String, required: true },
    icon: { type: String, required: true },
    order: { type: Number, default: 0 },
  },
  { timestamps: true },
)
skillSchema.index({ ownerId: 1, order: 1 })

const flashcardSchema = new Schema<FlashcardDoc>({
  question: { type: String, required: true, trim: true, maxlength: 500 },
  answer: { type: String, required: true, trim: true, maxlength: 3000 },
  srs: { type: srsSchema, default: () => ({}) },
})

const checklistItemSchema = new Schema<ChecklistItemDoc>(
  {
    id: { type: String, required: true },
    type: { type: String, enum: ["section", "topic"], default: "topic" },
    title: { type: String, required: true, trim: true, maxlength: 300 },
    done: { type: Boolean, default: false },
    doneAt: { type: Date, default: null },
  },
  { _id: false },
)

const noteSchema = new Schema<NoteDoc>(
  {
    ownerId: owner,
    kind: { type: String, enum: ["note", "tracker"], default: "note" },
    skillId: { type: Schema.Types.ObjectId, ref: "Skill", required: true, index: true },
    // No default: notes restored from an old backup keep falling back to their creation time.
    position: { type: Number },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    content: { type: Schema.Types.Mixed, required: true },
    contentText: { type: String, default: "" },
    summary: { type: String, default: "", maxlength: 4000 },
    tags: { type: [String], default: [], index: true },
    difficulty: { type: String, enum: ["easy", "medium", "hard"], default: "medium" },
    important: { type: Boolean, default: false },
    source: { type: String, default: "", maxlength: 500 },
    flashcards: { type: [flashcardSchema], default: [] },
    checklist: { type: [checklistItemSchema], default: [] },
    stats: {
      words: { type: Number, default: 0 },
      readingMinutes: { type: Number, default: 1 },
      codeBlocks: { type: Number, default: 0 },
      commands: { type: Number, default: 0 },
    },
    srs: { type: srsSchema, default: () => ({}) },
  },
  { timestamps: true, minimize: false },
)
noteSchema.index({ "srs.dueAt": 1 })
noteSchema.index({ skillId: 1, updatedAt: -1 })
noteSchema.index({ ownerId: 1, updatedAt: -1 })
noteSchema.index({ ownerId: 1, "srs.dueAt": 1 })

const reviewSchema = new Schema<ReviewDoc>(
  {
    ownerId: owner,
    noteId: { type: Schema.Types.ObjectId, required: true, index: true },
    skillId: { type: Schema.Types.ObjectId, required: true },
    cardId: { type: Schema.Types.ObjectId, default: null },
    kind: { type: String, enum: ["note", "card"], required: true },
    rating: { type: Number, required: true, min: 1, max: 4 },
    durationMs: { type: Number, default: 0 },
    intervalBefore: { type: Number, default: 0 },
    intervalAfter: { type: Number, default: 0 },
    reviewedAt: { type: Date, default: () => new Date(), index: true },
  },
  { versionKey: false },
)
reviewSchema.index({ ownerId: 1, reviewedAt: -1 })

/**
 * Registers a model, replacing one left over from before a hot reload — otherwise a schema change
 * (a new field, say) would be silently ignored in development until the server restarts.
 */
function model<T>(name: string, schema: Schema<T>): Model<T> {
  if (mongoose.models[name]) mongoose.deleteModel(name)
  return mongoose.model<T>(name, schema)
}

export const User = model<UserDoc>("User", userSchema)
export const Session = model<SessionDoc>("Session", sessionSchema)
export const LoginAttempt = model<LoginAttemptDoc>("LoginAttempt", loginAttemptSchema)
export const Skill = model<SkillDoc>("Skill", skillSchema)
export const Note = model<NoteDoc>("Note", noteSchema)
export const Review = model<ReviewDoc>("Review", reviewSchema)
