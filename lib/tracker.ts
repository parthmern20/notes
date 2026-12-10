// Index trackers: a course's topics, optionally grouped under section headings, ticked off as you
// finish them. Shared by the browser and the server.
import type { ChecklistItemType, ChecklistProgress } from "./types"

export const TRACKER_MAX_ITEMS = 1000
export const TRACKER_TITLE_MAX = 300

export const CHECKLIST_ID = /^[a-z0-9]{6,24}$/

/** A short random id for a checklist item (lowercase letters and digits). */
export function newChecklistId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => (b % 36).toString(36)).join("")
}

interface ItemLike {
  type?: ChecklistItemType | string
  done?: boolean
}

/** Counts topics only — section headings don't count towards progress. */
export function checklistProgress(items: readonly ItemLike[]): ChecklistProgress {
  let total = 0
  let done = 0
  for (const item of items) {
    if (item.type === "section") continue
    total += 1
    if (item.done) done += 1
  }
  return { total, done }
}

/** Whole percent, rounded down so 100% only shows once every topic is done. */
export function progressPercent({ total, done }: ChecklistProgress): number {
  if (!total) return 0
  return done >= total ? 100 : Math.floor((done / total) * 100)
}

export interface ChecklistGroup<T> {
  /** Null for topics that come before the first section heading. */
  section: T | null
  topics: T[]
}

/** Splits the flat list into sections, each with the topics that follow its heading. */
export function groupChecklist<T extends { type: ChecklistItemType }>(items: readonly T[]): ChecklistGroup<T>[] {
  const groups: ChecklistGroup<T>[] = []
  let current: ChecklistGroup<T> | null = null
  for (const item of items) {
    if (item.type === "section") {
      current = { section: item, topics: [] }
      groups.push(current)
    } else {
      if (!current) {
        current = { section: null, topics: [] }
        groups.push(current)
      }
      current.topics.push(item)
    }
  }
  return groups
}

export interface ParsedItem {
  type: ChecklistItemType
  title: string
  done: boolean
}

// "Section 2: …", "Module 3 - …", "Week 1", "Chapter IV" and similar start a section.
const SECTION_LINE = /^(?:section|module|chapter|week|part|unit|day)\s*(?:\d+|[ivxlc]+)\b/i

/**
 * Turns pasted text into checklist items, one per line. `# Heading` lines and lines like
 * "Section 2: …" or "Week 3" become sections; `- [x] Topic` keeps its tick; bullets are dropped.
 */
export function parseChecklistText(text: string): ParsedItem[] {
  const items: ParsedItem[] = []
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim()
    if (!line) continue
    let type: ChecklistItemType = "topic"
    let done = false
    const heading = /^#{1,6}\s+(.+)$/.exec(line)
    if (heading) {
      type = "section"
      line = heading[1]
    } else {
      const box = /^(?:[-*+•]\s+)?\[( |x|X)\]\s+(.+)$/.exec(line)
      if (box) {
        done = box[1] !== " "
        line = box[2]
      } else {
        line = line.replace(/^[-*+•]\s+/, "")
      }
      if (!box && SECTION_LINE.test(line)) type = "section"
    }
    const title = line.trim().slice(0, TRACKER_TITLE_MAX)
    if (title) items.push({ type, title, done: type === "topic" && done })
  }
  return items
}

/** "Lecture 1" … "Lecture 120": a quick start when you only know how many topics a course has. */
export function numberedTopics(count: number, prefix: string, start = 1): ParsedItem[] {
  const label = prefix.trim() || "Topic"
  return Array.from({ length: Math.max(0, Math.min(count, TRACKER_MAX_ITEMS)) }, (_, i) => ({
    type: "topic" as const,
    title: `${label} ${start + i}`.slice(0, TRACKER_TITLE_MAX),
    done: false,
  }))
}

/** A Markdown task list; sections become headings. */
export function checklistToMarkdown(items: readonly { type: ChecklistItemType; title: string; done: boolean }[]): string {
  const lines: string[] = []
  for (const item of items) {
    if (item.type === "section") lines.push("", `## ${item.title}`, "")
    else lines.push(`- [${item.done ? "x" : " "}] ${item.title}`)
  }
  return lines.join("\n").trim()
}
