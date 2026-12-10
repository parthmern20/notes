"use client"

import Link from "next/link"
import { formatDistanceToNowStrict } from "date-fns"
import { Clock, CodeXml, ListChecks, SquareTerminal, Star, Zap } from "lucide-react"
import { padLesson } from "@/lib/lessons"
import type { NoteSummaryDTO, SkillDTO } from "@/lib/types"
import { cn, plural } from "@/lib/utils"
import { spotlightHandlers } from "@/components/motion/motion"
import { MasteryBadge, SkillChip, SkillIcon } from "@/components/skills/skill-visuals"
import { TrackerBar, TrackerPercent } from "./tracker-progress"

export function dueLabel(note: Pick<NoteSummaryDTO, "srs">): { text: string; tone: "new" | "due" | "later" } {
  if (!note.srs.reviewCount) return { text: "Not revised yet", tone: "new" }
  const due = new Date(note.srs.dueAt)
  if (due <= new Date()) return { text: "Due now", tone: "due" }
  return { text: `Revise ${formatDistanceToNowStrict(due, { addSuffix: true })}`, tone: "later" }
}

function Meta({ note }: { note: NoteSummaryDTO }) {
  const due = dueLabel(note)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-3 [&_svg]:size-3.5">
      <span className="inline-flex items-center gap-1">
        <Clock /> {note.stats.readingMinutes} min
      </span>
      {note.stats.commands > 0 && (
        <span className="inline-flex items-center gap-1" title="Terminal commands">
          <SquareTerminal /> {note.stats.commands}
        </span>
      )}
      {note.stats.codeBlocks > 0 && (
        <span className="inline-flex items-center gap-1" title="Code snippets">
          <CodeXml /> {note.stats.codeBlocks}
        </span>
      )}
      {note.flashcardCount > 0 && (
        <span className="inline-flex items-center gap-1" title="Flashcards">
          <Zap /> {note.flashcardCount}
        </span>
      )}
      <span
        className={cn(
          "ml-auto font-medium",
          due.tone === "due" && "text-warning-ink",
          due.tone === "new" && "text-primary-ink",
        )}
      >
        {due.text}
      </span>
    </div>
  )
}

export function TrackerBadge({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex h-[22px] items-center gap-1 whitespace-nowrap rounded-full bg-primary-soft px-2 text-[11.5px] font-medium text-primary-ink", className)}>
      <ListChecks className="size-3" /> Index tracker
    </span>
  )
}

type Layout = "grid" | "row" | "compact"

/** An index tracker in a list: its progress takes the place of the excerpt and mastery. */
function TrackerCard({ note, skill, layout }: { note: NoteSummaryDTO; skill?: SkillDTO; layout: Layout }) {
  const progress = note.progress ?? { total: 0, done: 0 }
  const left = progress.total - progress.done
  const count = progress.total ? `${progress.done}/${plural(progress.total, "topic")}` : "No topics yet"

  if (layout === "compact") {
    return (
      <Link href={`/notes/${note.id}`} className="group flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-surface-2">
        {skill ? <SkillIcon icon={skill.icon} color={skill.color} size="sm" /> : <span className="size-8 shrink-0 rounded-lg bg-surface-2" />}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium transition-colors group-hover:text-primary-ink">{note.title}</span>
            {note.important && <Star className="size-3.5 shrink-0 fill-[#f5b53d] text-[#f5b53d]" aria-label="Important" />}
          </div>
          <div className="truncate text-xs text-fg-3">
            {skill && <span>{skill.name} · </span>}
            {count}
          </div>
        </div>
        <div className="flex w-24 shrink-0 items-center gap-2">
          <TrackerBar progress={progress} size="xs" label={`${note.title}: topics completed`} />
          <TrackerPercent progress={progress} className="text-xs" />
        </div>
      </Link>
    )
  }

  if (layout === "row") {
    return (
      <Link
        href={`/notes/${note.id}`}
        className="spotlight group flex flex-col gap-2 rounded-xl border border-transparent px-4 py-3 transition-colors hover:border-border hover:bg-surface sm:flex-row sm:items-center sm:gap-4"
        {...spotlightHandlers()}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {note.important && <Star className="size-3.5 shrink-0 fill-[#f5b53d] text-[#f5b53d]" aria-label="Important" />}
            <h3 className="truncate text-[15px] font-medium tracking-tight transition-colors group-hover:text-primary-ink">{note.title}</h3>
          </div>
          <p className="mt-0.5 text-[13px] text-fg-3">{count}</p>
        </div>
        <div className="flex shrink-0 items-center gap-3 sm:w-[340px]">
          <TrackerBadge />
          <TrackerBar progress={progress} size="sm" label={`${note.title}: topics completed`} />
          <TrackerPercent progress={progress} className="w-10 text-right text-[13px]" />
        </div>
      </Link>
    )
  }

  return (
    <Link
      href={`/notes/${note.id}`}
      className="spotlight group flex h-full flex-col gap-3 rounded-2xl border border-border bg-surface p-4 shadow-card transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-1 hover:border-border-strong hover:shadow-pop"
      {...spotlightHandlers()}
    >
      <div className="flex items-center gap-2">
        {skill && <SkillChip name={skill.name} color={skill.color} className="max-w-[55%]" />}
        {note.important && <Star className="size-4 shrink-0 fill-[#f5b53d] text-[#f5b53d]" aria-label="Important" />}
        <span className="ml-auto">
          <TrackerBadge />
        </span>
      </div>
      <h3 className="line-clamp-2 text-[15.5px] font-semibold leading-snug tracking-tight transition-colors group-hover:text-primary-ink">{note.title}</h3>
      <div className="grid gap-1.5">
        <div className="flex items-center gap-3">
          <TrackerBar progress={progress} size="md" label={`${note.title}: topics completed`} />
          <TrackerPercent progress={progress} className="text-sm" />
        </div>
        <div className="text-xs text-fg-3">{count}</div>
      </div>
      {note.tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {note.tags.slice(0, 4).map((t) => (
            <span key={t} className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] font-medium text-fg-2">
              #{t}
            </span>
          ))}
        </div>
      )}
      <div className="mt-auto flex items-center gap-3 border-t border-border pt-3 text-xs text-fg-3">
        <span className={cn("font-medium", progress.total && !left ? "text-success-ink" : "text-primary-ink")}>
          {!progress.total ? "Add topics" : left ? `${left} to go` : "All topics done"}
        </span>
        <span className="ml-auto">Updated {formatDistanceToNowStrict(new Date(note.updatedAt), { addSuffix: true })}</span>
      </div>
    </Link>
  )
}

function LessonNumber({ n, className }: { n: number; className?: string }) {
  return (
    <span className={cn("inline-flex h-[22px] shrink-0 items-center rounded-full bg-surface-2 px-2 font-mono text-[11px] font-semibold tabular-nums text-fg-2", className)} title={`Lesson ${n}`}>
      <span className="sr-only">Lesson </span>
      {padLesson(n)}
    </span>
  )
}

export function NoteCard({
  note,
  skill,
  layout = "grid",
  lesson,
}: {
  note: NoteSummaryDTO
  skill?: SkillDTO
  layout?: Layout
  /** Shown when the list is in lesson order. */
  lesson?: number
}) {
  if (note.kind === "tracker") return <TrackerCard note={note} skill={skill} layout={layout} />
  if (layout === "compact") {
    const due = dueLabel(note)
    return (
      <Link href={`/notes/${note.id}`} className="group flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-surface-2">
        {skill ? <SkillIcon icon={skill.icon} color={skill.color} size="sm" /> : <span className="size-8 shrink-0 rounded-lg bg-surface-2" />}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium transition-colors group-hover:text-primary-ink">{note.title}</span>
            {note.important && <Star className="size-3.5 shrink-0 fill-[#f5b53d] text-[#f5b53d]" aria-label="Important" />}
          </div>
          <div className="truncate text-xs text-fg-3">
            {skill && <span>{skill.name} · </span>}
            <span className={cn(due.tone === "due" && "font-medium text-warning-ink", due.tone === "new" && "font-medium text-primary-ink")}>{due.text}</span>
          </div>
        </div>
        <MasteryBadge level={note.mastery} className="shrink-0" />
      </Link>
    )
  }

  if (layout === "row") {
    return (
      <Link
        href={`/notes/${note.id}`}
        className="spotlight group flex flex-col gap-2 rounded-xl border border-transparent px-4 py-3 transition-colors hover:border-border hover:bg-surface sm:flex-row sm:items-center sm:gap-4"
        {...spotlightHandlers()}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {lesson !== undefined && <LessonNumber n={lesson} className="h-5 px-1.5" />}
            {note.important && <Star className="size-3.5 shrink-0 fill-[#f5b53d] text-[#f5b53d]" aria-label="Important" />}
            <h3 className="truncate text-[15px] font-medium tracking-tight transition-colors group-hover:text-primary-ink">{note.title}</h3>
          </div>
          {note.excerpt && <p className="mt-0.5 line-clamp-1 text-[13px] text-fg-3">{note.excerpt}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-3 sm:w-[340px]">
          <MasteryBadge level={note.mastery} />
          <div className="flex-1">
            <Meta note={note} />
          </div>
        </div>
      </Link>
    )
  }

  return (
    <Link
      href={`/notes/${note.id}`}
      className="spotlight group flex h-full flex-col gap-3 rounded-2xl border border-border bg-surface p-4 shadow-card transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-1 hover:border-border-strong hover:shadow-pop"
      {...spotlightHandlers()}
    >
      <div className="flex items-center gap-2">
        {lesson !== undefined && <LessonNumber n={lesson} />}
        {skill && <SkillChip name={skill.name} color={skill.color} className="max-w-[60%]" />}
        {note.important && <Star className="size-4 shrink-0 fill-[#f5b53d] text-[#f5b53d]" aria-label="Important" />}
        <span className="ml-auto">
          <MasteryBadge level={note.mastery} />
        </span>
      </div>
      <div className="min-w-0">
        <h3 className="line-clamp-2 text-[15.5px] font-semibold leading-snug tracking-tight transition-colors group-hover:text-primary-ink">
          {note.title}
        </h3>
        <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-fg-3">{note.excerpt || "No content yet."}</p>
      </div>
      {note.tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {note.tags.slice(0, 4).map((t) => (
            <span key={t} className="rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] font-medium text-fg-2">
              #{t}
            </span>
          ))}
        </div>
      )}
      <div className="mt-auto border-t border-border pt-3">
        <Meta note={note} />
      </div>
    </Link>
  )
}
