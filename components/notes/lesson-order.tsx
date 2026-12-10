"use client"

import { useEffect, useMemo, useState, type KeyboardEvent } from "react"
import { Reorder, useDragControls } from "motion/react"
import { toast } from "sonner"
import {
  ArrowDown,
  ArrowDownAZ,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpDown,
  ArrowUpToLine,
  ArrowUpZA,
  CalendarArrowDown,
  CalendarArrowUp,
  Ellipsis,
  GripVertical,
  ListChecks,
  Repeat,
} from "lucide-react"
import { api, errorMessage, lessonsQuery, revalidate, useNotes } from "@/lib/client/api"
import { lessonNumbers, padLesson } from "@/lib/lessons"
import { progressPercent } from "@/lib/tracker"
import type { NoteSummaryDTO } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Button, buttonVariants } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Tooltip } from "@/components/ui/overlays"
import { Card, EmptyState, Skeleton } from "@/components/ui/primitives"
import { ErrorState } from "@/components/ui/states"

type QuickSort = "title" | "title-desc" | "oldest" | "newest" | "reverse"

// "Lecture 2" before "Lecture 10".
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })

const iconButton =
  "grid size-8 place-items-center rounded-lg text-fg-3 transition-colors hover:bg-surface-3 hover:text-fg disabled:pointer-events-none disabled:opacity-30 [&_svg]:size-4"

function LessonRow({
  note,
  number,
  index,
  count,
  onMove,
  onMoveTo,
}: {
  note: NoteSummaryDTO
  number: number | undefined
  index: number
  count: number
  onMove: (by: -1 | 1) => void
  onMoveTo: (to: number) => void
}) {
  const drag = useDragControls()
  const tracker = note.kind === "tracker"
  const onKeyDown = (e: KeyboardEvent<HTMLLIElement>) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return
    e.preventDefault()
    onMove(e.key === "ArrowUp" ? -1 : 1)
  }
  return (
    <Reorder.Item
      value={note.id}
      dragListener={false}
      dragControls={drag}
      as="li"
      onKeyDown={onKeyDown}
      whileDrag={{ scale: 1.015, boxShadow: "var(--shadow-lg)", zIndex: 10 }}
      className="group relative flex items-center gap-1.5 rounded-xl border border-transparent bg-surface py-1.5 pl-1 pr-1.5 transition-colors focus-within:border-border hover:border-border hover:bg-surface-2"
    >
      <button
        type="button"
        aria-label={`Drag “${note.title}” to a new place`}
        onPointerDown={(e) => drag.start(e)}
        className="grid h-9 w-7 shrink-0 cursor-grab touch-none place-items-center rounded-lg text-fg-3 transition-colors hover:bg-surface-3 hover:text-fg active:cursor-grabbing"
      >
        <GripVertical className="size-4" />
      </button>
      <span className="grid w-7 shrink-0 place-items-center font-mono text-xs font-semibold tabular-nums text-fg-3">
        {tracker ? <ListChecks className="size-4 text-primary-ink" aria-label="Index tracker" /> : padLesson(number ?? index + 1)}
      </span>
      <div className="min-w-0 flex-1 pl-1">
        <div className="truncate text-sm font-medium">{note.title}</div>
        <div className="truncate text-xs text-fg-3">
          {tracker ? `Index tracker · ${progressPercent(note.progress ?? { total: 0, done: 0 })}% done` : `${note.stats.readingMinutes} min read`}
        </div>
      </div>
      <div className="flex shrink-0 items-center">
        <Tooltip content="Move up" shortcut="Alt ↑">
          <button type="button" aria-label={`Move “${note.title}” up`} disabled={index === 0} onClick={() => onMove(-1)} className={iconButton}>
            <ArrowUp />
          </button>
        </Tooltip>
        <Tooltip content="Move down" shortcut="Alt ↓">
          <button type="button" aria-label={`Move “${note.title}” down`} disabled={index === count - 1} onClick={() => onMove(1)} className={iconButton}>
            <ArrowDown />
          </button>
        </Tooltip>
        <DropdownMenu>
          <DropdownMenuTrigger className={iconButton} aria-label={`More ways to move “${note.title}”`}>
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem icon={<ArrowUpToLine />} disabled={index === 0} onSelect={() => onMoveTo(0)}>
              Move to top
            </DropdownMenuItem>
            <DropdownMenuItem icon={<ArrowDownToLine />} disabled={index === count - 1} onSelect={() => onMoveTo(count - 1)}>
              Move to bottom
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </Reorder.Item>
  )
}

/**
 * Arranges a skill's lessons. The saved order numbers the lessons, drives Previous / Next on each
 * note and decides the order of PDF exports.
 */
export function LessonOrderEditor({ skillId, onDone }: { skillId: string; onDone: () => void }) {
  const { data: lessons, error, mutate } = useNotes(lessonsQuery(skillId))
  const [order, setOrder] = useState<string[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [announcement, setAnnouncement] = useState("")

  useEffect(() => {
    if (lessons && !order) setOrder(lessons.map((n) => n.id))
  }, [lessons, order])

  const byId = useMemo(() => new Map((lessons ?? []).map((n) => [n.id, n])), [lessons])
  const items = (order ?? []).flatMap((id) => byId.get(id) ?? [])
  const numbers = lessonNumbers(items)
  const changed = Boolean(lessons && order && order.some((id, i) => id !== lessons[i]?.id))

  const moveTo = (from: number, to: number) => {
    if (!order || to < 0 || to >= order.length || to === from) return
    const next = [...order]
    const [id] = next.splice(from, 1)
    next.splice(to, 0, id)
    setOrder(next)
    setAnnouncement(`Moved “${byId.get(id)?.title}” to position ${to + 1} of ${next.length}.`)
  }

  const quickSort = (kind: QuickSort) => {
    const sorted = [...items]
    if (kind === "title") sorted.sort((a, b) => collator.compare(a.title, b.title))
    if (kind === "title-desc") sorted.sort((a, b) => collator.compare(b.title, a.title))
    if (kind === "oldest") sorted.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    if (kind === "newest") sorted.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    if (kind === "reverse") sorted.reverse()
    setOrder(sorted.map((n) => n.id))
    setAnnouncement("Lessons re-sorted. Save to keep this order.")
  }

  const save = async () => {
    if (!order) return
    setSaving(true)
    try {
      await api.arrangeLessons(skillId, order)
      await mutate(items, { revalidate: false })
      // Lists, Previous / Next on open notes and the cheat sheet all follow the new order.
      void revalidate("/api/notes", "/api/snippets")
      toast.success("Lesson order saved")
      onDone()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  if (error && !lessons) return <ErrorState error={error} onRetry={() => mutate()} title="Couldn't load the lessons" />

  return (
    <Card className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3 border-b border-border px-4 py-3.5 sm:px-5">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="flex items-center gap-2 font-semibold tracking-tight">
            <ArrowUpDown className="size-4 text-primary-ink" /> Arrange lessons
          </h2>
          <p className="mt-0.5 text-[13px] leading-relaxed text-fg-3">
            Drag a lesson by its handle, or use the arrows. Lesson numbers, Previous / Next and PDF exports follow this order.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger className={buttonVariants({ variant: "secondary", size: "sm" })} disabled={!items.length || saving}>
              <ArrowDownAZ /> Sort
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem icon={<ArrowDownAZ />} onSelect={() => quickSort("title")}>
                Title A–Z
              </DropdownMenuItem>
              <DropdownMenuItem icon={<ArrowUpZA />} onSelect={() => quickSort("title-desc")}>
                Title Z–A
              </DropdownMenuItem>
              <DropdownMenuItem icon={<CalendarArrowUp />} onSelect={() => quickSort("oldest")}>
                Oldest first
              </DropdownMenuItem>
              <DropdownMenuItem icon={<CalendarArrowDown />} onSelect={() => quickSort("newest")}>
                Newest first
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem icon={<Repeat />} onSelect={() => quickSort("reverse")}>
                Reverse order
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="ghost" size="sm" onClick={onDone} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={() => void save()} loading={saving} disabled={!changed}>
            Save order
          </Button>
        </div>
      </div>
      {!lessons || !order ? (
        <div className="grid gap-2 p-3">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-12 rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={<ArrowUpDown />} title="Nothing to arrange yet" description="Add a few notes to this skill, then put them in the order you study them." className="py-12" />
      ) : (
        <Reorder.Group axis="y" as="ol" values={order} onReorder={setOrder} className="grid gap-1 p-2" aria-label="Lessons in order">
          {items.map((note, i) => (
            <LessonRow
              key={note.id}
              note={note}
              number={numbers.get(note.id)}
              index={i}
              count={items.length}
              onMove={(by) => moveTo(i, i + by)}
              onMoveTo={(to) => moveTo(i, to)}
            />
          ))}
        </Reorder.Group>
      )}
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </Card>
  )
}
