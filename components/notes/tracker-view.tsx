"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { format, formatDistanceToNowStrict, isThisYear, isToday, isYesterday } from "date-fns"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { toast } from "sonner"
import type { KeyedMutator } from "swr"
import {
  CalendarCheck,
  CalendarClock,
  CheckCheck,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Download,
  Ellipsis,
  FileDown,
  Flag,
  Link2,
  ListChecks,
  Pencil,
  RotateCcw,
  Star,
  Trash,
} from "lucide-react"
import { api, errorMessage, revalidateNoteLists, revalidateNotesData } from "@/lib/client/api"
import { useStoredState } from "@/lib/client/hooks"
import { checklistProgress, checklistToMarkdown, groupChecklist, progressPercent, type ChecklistGroup } from "@/lib/tracker"
import type { ChecklistItemDTO, NoteDTO, NoteResponse, SkillDTO } from "@/lib/types"
import { cn, downloadFile, plural, safeFilename } from "@/lib/utils"
import { downloadNotePdf } from "@/components/export/export-actions"
import { AnimatedNumber } from "@/components/motion/motion"
import { SkillChip } from "@/components/skills/skill-visuals"
import { Button, buttonVariants } from "@/components/ui/button"
import { useConfirm } from "@/components/ui/confirm"
import { copyText } from "@/components/ui/copy-button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Tooltip } from "@/components/ui/overlays"
import { Card, EmptyState } from "@/components/ui/primitives"
import { Segmented } from "@/components/ui/segmented"
import { TrackerBar } from "./tracker-progress"

type Filter = "all" | "todo" | "done"
const DAY = 86_400_000

function shortDate(iso: string): string {
  const d = new Date(iso)
  if (isToday(d)) return "Today"
  if (isYesterday(d)) return "Yesterday"
  return format(d, isThisYear(d) ? "MMM d" : "MMM d, yyyy")
}

function trackerMarkdown(note: NoteDTO, items: ChecklistItemDTO[], skillName?: string): string {
  const { done, total } = checklistProgress(items)
  const meta = [skillName && `Skill: ${skillName}`, `Progress: ${done}/${total} topics (${progressPercent({ done, total })}%)`, note.source && `Course: ${note.source}`]
  return [`# ${note.title}`, "", meta.filter(Boolean).join("  \n"), "", checklistToMarkdown(items), ""].join("\n")
}

/** Pace from the last 14 days of completions, and when you'd finish at that pace. */
function insightsOf(items: ChecklistItemDTO[]) {
  const now = Date.now()
  const done = items.filter((i) => i.type === "topic" && i.done && i.doneAt)
  const times = done.map((i) => Date.parse(i.doneAt!))
  const thisWeek = times.filter((t) => t >= now - 7 * DAY).length
  const last = done.reduce<ChecklistItemDTO | null>((a, b) => (!a || Date.parse(b.doneAt!) > Date.parse(a.doneAt!) ? b : a), null)
  const remaining = items.filter((i) => i.type === "topic" && !i.done).length
  const recent = times.filter((t) => t >= now - 14 * DAY)
  let finish: Date | null = null
  if (remaining > 0 && recent.length >= 2) {
    const span = Math.max(3, (now - Math.min(...recent)) / DAY)
    finish = new Date(now + (remaining / (recent.length / span)) * DAY)
  }
  return { thisWeek, last, remaining, finish }
}

function Checkmark({ done }: { done: boolean }) {
  return (
    <span
      className={cn(
        "grid size-5 shrink-0 place-items-center rounded-md border-2 transition-colors duration-200",
        done ? "border-success bg-success text-white" : "border-border-strong bg-surface group-hover:border-primary",
      )}
    >
      <AnimatePresence initial={false}>
        {done && (
          <motion.svg key="tick" viewBox="0 0 16 16" className="size-3.5" aria-hidden initial={{ scale: 0.6 }} animate={{ scale: 1 }} exit={{ scale: 0.6, opacity: 0 }}>
            <motion.path
              d="M3.5 8.5l3 3 6-7"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.4}
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
            />
          </motion.svg>
        )}
      </AnimatePresence>
    </span>
  )
}

function TopicRow({ item, next, onToggle }: { item: ChecklistItemDTO; next: boolean; onToggle: (item: ChecklistItemDTO) => void }) {
  return (
    <li id={`topic-${item.id}`} className="scroll-mt-28">
      <button
        type="button"
        role="checkbox"
        aria-checked={item.done}
        onClick={() => onToggle(item)}
        className={cn(
          "group flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left outline-none transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
          next && "bg-primary-soft hover:bg-[color-mix(in_oklab,var(--primary)_14%,transparent)]",
        )}
      >
        <span className="pt-px">
          <Checkmark done={item.done} />
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 text-[14.5px] leading-relaxed transition-colors duration-200",
            item.done ? "text-fg-3 line-through decoration-fg-3/40" : "text-fg",
          )}
        >
          {item.title}
        </span>
        {next && <span className="mt-0.5 shrink-0 rounded-full bg-primary px-2 py-0.5 text-[10.5px] font-semibold text-primary-fg">Up next</span>}
        {item.done && item.doneAt && <span className="mt-0.5 shrink-0 text-xs tabular-nums text-fg-3">{shortDate(item.doneAt)}</span>}
      </button>
    </li>
  )
}

function SectionCard({
  group,
  filter,
  collapsed,
  nextId,
  onCollapse,
  onToggle,
  onSetAll,
}: {
  group: ChecklistGroup<ChecklistItemDTO>
  filter: Filter
  collapsed: boolean
  nextId: string | null
  onCollapse: () => void
  onToggle: (item: ChecklistItemDTO) => void
  onSetAll: (topics: ChecklistItemDTO[], done: boolean) => void
}) {
  const progress = checklistProgress(group.topics)
  const visible = filter === "all" ? group.topics : group.topics.filter((t) => (filter === "done" ? t.done : !t.done))
  if (filter !== "all" && !visible.length) return null
  const complete = progress.total > 0 && progress.done === progress.total
  const open = !group.section || !collapsed

  return (
    <Card className="overflow-hidden">
      {group.section && (
        <div className="flex items-center gap-2 py-2 pl-2 pr-2.5 sm:pl-3">
          <button
            type="button"
            onClick={onCollapse}
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2 text-left outline-none transition-colors hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
          >
            <ChevronRight className={cn("size-4 shrink-0 text-fg-3 transition-transform duration-200", open && "rotate-90")} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="truncate font-semibold tracking-tight">{group.section.title}</span>
                {complete && <CheckCheck className="size-4 shrink-0 text-success-ink" aria-label="Section complete" />}
              </span>
              <span className="mt-1.5 flex items-center gap-2.5">
                <TrackerBar progress={progress} size="sm" className="max-w-56" label={`${group.section.title}: topics completed`} />
                <span className="shrink-0 text-xs tabular-nums text-fg-3">
                  {progress.done}/{progress.total}
                </span>
              </span>
            </span>
          </button>
          {progress.total > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger className={buttonVariants({ variant: "ghost", size: "icon-sm" })} aria-label={`Actions for ${group.section.title}`}>
                <Ellipsis />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {!complete && (
                  <DropdownMenuItem icon={<CheckCheck />} onSelect={() => onSetAll(group.topics, true)}>
                    Mark section done
                  </DropdownMenuItem>
                )}
                {progress.done > 0 && (
                  <DropdownMenuItem icon={<RotateCcw />} onSelect={() => onSetAll(group.topics, false)}>
                    Mark section not done
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      )}
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
            className="overflow-hidden"
          >
            {visible.length ? (
              <ul className={cn("grid gap-0.5 p-1.5 sm:p-2", group.section && "border-t border-border")}>
                {visible.map((t) => (
                  <TopicRow key={t.id} item={t} next={t.id === nextId} onToggle={onToggle} />
                ))}
              </ul>
            ) : (
              <p className="border-t border-border px-5 py-4 text-sm text-fg-3">No topics in this section yet.</p>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </Card>
  )
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-[color-mix(in_oklab,var(--surface)_80%,transparent)] px-4 py-3 backdrop-blur [&_svg]:size-4">
      <div className="flex items-center gap-1.5 text-xs text-fg-3">
        {icon} {label}
      </div>
      <div className="mt-1 truncate text-lg font-semibold tabular-nums tracking-tight">{value}</div>
    </div>
  )
}

/** The page for an index tracker: overall progress, then each section's topics to tick off. */
export function TrackerView({ data, skill, mutate }: { data: NoteResponse; skill?: SkillDTO; mutate: KeyedMutator<NoteResponse> }) {
  const note = data.note
  const router = useRouter()
  const confirm = useConfirm()
  const reduce = useReducedMotion()
  const [filter, setFilter] = useStoredState<Filter>("mnemo:tracker-filter", "all")
  const [collapsed, setCollapsed] = useStoredState<string[]>(`mnemo:tracker-collapsed:${note.id}`, [])

  // Ticks show at once; saves run one after another so the server sees them in the order clicked.
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const queue = useRef<Promise<void>>(Promise.resolve())
  const inflight = useRef(0)

  const items = useMemo(
    () =>
      note.checklist.map((i) =>
        i.id in pending && i.type === "topic" ? { ...i, done: pending[i.id], doneAt: pending[i.id] ? (i.doneAt ?? new Date().toISOString()) : null } : i,
      ),
    [note.checklist, pending],
  )
  const groups = useMemo(() => groupChecklist(items), [items])
  const progress = checklistProgress(items)
  const percent = progressPercent(progress)
  const insights = useMemo(() => insightsOf(items), [items])
  const next = items.find((i) => i.type === "topic" && !i.done) ?? null
  const sections = groups.filter((g) => g.section).length

  // Celebrate when a tick finishes the course (not when opening a finished one).
  const lastPercent = useRef(percent)
  useEffect(() => {
    if (lastPercent.current < 100 && percent === 100) {
      toast.success("Course complete!", { description: `All ${plural(progress.total, "topic")} done. Great work.` })
      if (!reduce) {
        void import("canvas-confetti").then(({ default: confetti }) => {
          const colors = ["#7c6cff", "#5b4cf0", "#22b8f0", "#f5b53d", "#2fbf71"]
          confetti({ particleCount: 120, spread: 80, startVelocity: 42, origin: { y: 0.6 }, colors })
        })
      }
    }
    lastPercent.current = percent
  }, [percent, progress.total, reduce])

  const setDone = (ids: string[], done: boolean) => {
    if (!ids.length) return
    setPending((p) => ({ ...p, ...Object.fromEntries(ids.map((id) => [id, done])) }))
    inflight.current += 1
    queue.current = queue.current
      .then(async () => {
        try {
          const saved = await api.setTopicsDone(note.id, ids, done)
          await mutate((current) => (current ? { ...current, note: saved } : current), { revalidate: false })
        } catch (err) {
          toast.error("Couldn't save that change", { description: errorMessage(err) })
        } finally {
          // Drop the optimistic value unless a newer click replaced it; a failed save falls back to the server's.
          setPending((p) => {
            const rest = { ...p }
            for (const id of ids) if (rest[id] === done) delete rest[id]
            return rest
          })
        }
      })
      .finally(() => {
        if (--inflight.current === 0) void revalidateNoteLists()
      })
  }

  const toggle = (item: ChecklistItemDTO) => setDone([item.id], !item.done)
  const setAll = (topics: ChecklistItemDTO[], done: boolean) =>
    setDone(
      topics.filter((t) => t.done !== done).map((t) => t.id),
      done,
    )

  const toggleCollapse = (id: string) => setCollapsed((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))
  const sectionIds = groups.flatMap((g) => (g.section ? [g.section.id] : []))
  const allCollapsed = sectionIds.length > 0 && sectionIds.every((id) => collapsed.includes(id))

  const jumpToNext = () => {
    if (!next) return
    const group = groups.find((g) => g.topics.some((t) => t.id === next.id))
    if (group?.section && collapsed.includes(group.section.id)) toggleCollapse(group.section.id)
    if (filter === "done") setFilter("all")
    // Give a section that was just expanded a moment to render.
    setTimeout(() => document.getElementById(`topic-${next.id}`)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" }), 80)
  }

  const resetProgress = async () => {
    const ok = await confirm({
      title: "Reset progress?",
      description: `All ${plural(progress.done, "completed topic")} will be marked as not done, so you can go through the course again.`,
      confirmLabel: "Reset progress",
      tone: "danger",
    })
    if (ok) setAll(items, false)
  }

  const remove = async () => {
    const ok = await confirm({
      title: `Delete “${note.title}”?`,
      description: "The tracker and its topic list will be permanently deleted.",
      confirmLabel: "Delete tracker",
      tone: "danger",
    })
    if (!ok) return
    try {
      await api.deleteNote(note.id)
      toast.success("Tracker deleted")
      void revalidateNotesData()
      router.push(skill ? `/skills/${skill.id}` : "/notes")
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const complete = progress.total > 0 && progress.done === progress.total

  return (
    <div className="mx-auto grid w-full max-w-[880px] gap-6">
      <nav className="flex items-center gap-1.5 text-sm text-fg-3" aria-label="Breadcrumb">
        <Link href="/skills" className="transition-colors hover:text-fg">
          Skills
        </Link>
        <ChevronRight className="size-3.5" />
        {skill ? (
          <Link href={`/skills/${skill.id}`} className="truncate transition-colors hover:text-fg">
            {skill.name}
          </Link>
        ) : (
          <span>…</span>
        )}
      </nav>

      <header>
        <div className="flex flex-wrap items-center gap-2">
          {skill && <SkillChip name={skill.name} color={skill.color} />}
          <span className="inline-flex h-[22px] items-center gap-1 rounded-full bg-primary-soft px-2 text-[11.5px] font-medium text-primary-ink">
            <ListChecks className="size-3" /> Index tracker
          </span>
          {note.important && (
            <span className="inline-flex h-[22px] items-center gap-1 rounded-full border border-[color-mix(in_oklab,#f5b53d_40%,transparent)] bg-[color-mix(in_oklab,#f5b53d_12%,transparent)] px-2 text-[11.5px] font-medium text-warning-ink">
              <Star className="size-3 fill-current" /> Important
            </span>
          )}
        </div>
        <h1 className="mt-4 text-3xl font-semibold leading-tight tracking-tight sm:text-[40px] sm:leading-[1.12]">{note.title}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-fg-3">
          <span>
            {plural(progress.total, "topic")}
            {sections > 0 && ` in ${plural(sections, "section")}`}
          </span>
          <span>Updated {formatDistanceToNowStrict(new Date(note.updatedAt), { addSuffix: true })}</span>
          {note.source && (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Link2 className="size-4 shrink-0" />
              {/^https?:\/\//i.test(note.source) ? (
                <a href={note.source} target="_blank" rel="noopener noreferrer nofollow" className="truncate text-primary-ink underline-offset-2 hover:underline">
                  Course link
                </a>
              ) : (
                <span className="truncate text-fg-2">{note.source}</span>
              )}
            </span>
          )}
        </div>
        {note.tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {note.tags.map((t) => (
              <Link key={t} href={`/notes?tag=${encodeURIComponent(t)}`} className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-medium text-fg-2 transition-colors hover:bg-primary-soft hover:text-primary-ink">
                #{t}
              </Link>
            ))}
          </div>
        )}
      </header>

      {/* Progress */}
      <Card className="relative overflow-hidden p-6 sm:p-7">
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
          <div
            className={cn(
              "absolute -right-20 -top-24 size-80 rounded-full blur-2xl transition-colors duration-700",
              complete ? "bg-[radial-gradient(circle,rgb(47_191_113/0.28),transparent_65%)]" : "bg-[radial-gradient(circle,rgb(124_108_255/0.32),transparent_65%)]",
            )}
          />
          <div className="absolute -bottom-28 left-10 size-72 rounded-full bg-[radial-gradient(circle,rgb(34_190_240/0.16),transparent_65%)] blur-2xl" />
        </div>
        <div className="relative">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
            <div className="flex items-end gap-3">
              <span className={cn("text-[56px] font-semibold leading-none tracking-tighter tabular-nums", complete && "text-success-ink")}>
                <AnimatedNumber value={percent} />
                <span className="text-3xl">%</span>
              </span>
              <span className="pb-1.5 text-sm leading-snug text-fg-2">
                {complete ? "complete — every topic done" : "complete"}
                <br />
                <span className="text-fg-3">
                  {progress.done} of {plural(progress.total, "topic")}
                </span>
              </span>
            </div>
            <Link href={`/notes/${note.id}/edit`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
              <Pencil /> Edit topics
            </Link>
          </div>
          <TrackerBar progress={progress} size="lg" className="mt-5" label="Course progress" />

          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat icon={<Flag />} label="Remaining" value={insights.remaining} />
            <Stat icon={<CalendarCheck />} label="Done this week" value={insights.thisWeek} />
            <Stat
              icon={<CalendarClock />}
              label="Projected finish"
              value={
                complete ? (
                  "Finished"
                ) : insights.finish ? (
                  <Tooltip content="At your pace over the last two weeks">
                    <span>{format(insights.finish, isThisYear(insights.finish) ? "MMM d" : "MMM d, yyyy")}</span>
                  </Tooltip>
                ) : (
                  <span className="text-fg-3">—</span>
                )
              }
            />
          </div>

          {next && (
            <div className="mt-5 flex flex-wrap items-center gap-3 rounded-2xl border border-[color-mix(in_oklab,var(--primary)_25%,var(--border))] bg-primary-soft px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-primary-ink">Up next</div>
                <button type="button" onClick={jumpToNext} className="block max-w-full truncate text-left font-medium hover:underline">
                  {next.title}
                </button>
              </div>
              <Button size="sm" variant="primary" onClick={() => toggle(next)}>
                <CheckCheck /> Mark done
              </Button>
            </div>
          )}
          {insights.last && (
            <p className="mt-3 truncate text-xs text-fg-3">
              Last completed: <span className="text-fg-2">{insights.last.title}</span> · {formatDistanceToNowStrict(new Date(insights.last.doneAt!), { addSuffix: true })}
            </p>
          )}
        </div>
      </Card>

      {/* Topics */}
      {progress.total === 0 && sections === 0 ? (
        <Card>
          <EmptyState
            icon={<ListChecks />}
            title="No topics yet"
            description="Add the course's topics — type them, paste the whole contents, or generate “Lecture 1 … 120”."
            action={
              <Link href={`/notes/${note.id}/edit`} className={buttonVariants({ variant: "primary" })}>
                <Pencil /> Add topics
              </Link>
            }
          />
        </Card>
      ) : (
        <section className="grid gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              size="sm"
              ariaLabel="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All", count: progress.total },
                { value: "todo", label: "To do", count: progress.total - progress.done },
                { value: "done", label: "Done", count: progress.done },
              ]}
            />
            {sections > 1 && (
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setCollapsed(allCollapsed ? [] : sectionIds)}>
                {allCollapsed ? <ChevronsUpDown /> : <ChevronsDownUp />}
                <span className="max-sm:sr-only">{allCollapsed ? "Expand all" : "Collapse all"}</span>
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger className={buttonVariants({ variant: "ghost", size: "icon-sm", className: sections > 1 ? "" : "ml-auto" })} aria-label="More actions">
                <Ellipsis />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem icon={<FileDown />} onSelect={() => void downloadNotePdf({ ...note, checklist: items }, skill, null)}>
                  Export as PDF
                </DropdownMenuItem>
                <DropdownMenuItem
                  icon={<Download />}
                  onSelect={() => downloadFile(`${safeFilename(note.title)}.md`, trackerMarkdown(note, items, skill?.name), "text/markdown")}
                >
                  Export as Markdown
                </DropdownMenuItem>
                <DropdownMenuItem
                  icon={<Link2 />}
                  onSelect={async () => {
                    if (await copyText(window.location.href)) toast.success("Link copied")
                  }}
                >
                  Copy link
                </DropdownMenuItem>
                {progress.done > 0 && (
                  <DropdownMenuItem icon={<RotateCcw />} onSelect={() => void resetProgress()}>
                    Reset progress
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem icon={<Trash />} tone="danger" onSelect={() => void remove()}>
                  Delete tracker
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {filter !== "all" && (filter === "done" ? progress.done : progress.total - progress.done) === 0 ? (
            <Card>
              <EmptyState
                className="py-10"
                icon={<CheckCheck />}
                title={filter === "done" ? "Nothing ticked off yet" : "Nothing left to do"}
                description={filter === "done" ? "Topics you complete appear here." : "Every topic is done — nice work."}
              />
            </Card>
          ) : (
            groups.map((group, i) => (
              <SectionCard
                key={group.section?.id ?? `loose-${i}`}
                group={group}
                filter={filter}
                collapsed={group.section ? collapsed.includes(group.section.id) : false}
                nextId={next?.id ?? null}
                onCollapse={() => group.section && toggleCollapse(group.section.id)}
                onToggle={toggle}
                onSetAll={setAll}
              />
            ))
          )}
        </section>
      )}
    </div>
  )
}
