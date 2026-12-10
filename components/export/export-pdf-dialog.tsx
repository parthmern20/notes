"use client"

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { toast } from "sonner"
import { Check, FileDown, GripVertical, ListChecks, Minus } from "lucide-react"
import { Checkbox } from "radix-ui"
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Modifier,
  type UniqueIdentifier,
} from "@dnd-kit/core"
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { errorMessage, useFeatures } from "@/lib/client/api"
import { useStoredState } from "@/lib/client/hooks"
import { lessonNumbers, padLesson } from "@/lib/lessons"
import { progressPercent } from "@/lib/tracker"
import type { NoteSummaryDTO, SkillDTO } from "@/lib/types"
import { cn, downloadBlob, plural, safeFilename } from "@/lib/utils"
import { DRAG_INSTRUCTIONS, lessonAnnouncements } from "@/components/notes/sortable-lessons"
import { useLessonOrder } from "@/components/notes/use-lesson-order"
import { Button, Spinner } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, Switch } from "@/components/ui/overlays"
import { Skeleton } from "@/components/ui/primitives"
import { Segmented } from "@/components/ui/segmented"
import { warnAboutExport } from "./export-actions"
import type { ExportStage } from "./pdf-export"
import { DEFAULT_PDF_OPTIONS, PDF_OPTIONS_KEY, pdfOptionsOf, type PaperSize, type PdfOptions } from "./pdf-options"

function stageLabel(stage: ExportStage): string {
  switch (stage.stage) {
    case "notes":
      return `Loading lessons ${stage.done} of ${stage.total}…`
    case "images":
      return `Loading images ${stage.done} of ${stage.total}…`
    case "fonts":
      return "Loading fonts…"
    case "layout":
      return "Laying out pages…"
  }
}

function Tick({ checked, className, ...props }: { checked: boolean | "indeterminate"; onCheckedChange: (checked: boolean) => void; className?: string; id?: string; disabled?: boolean; "aria-label"?: string }) {
  return (
    <Checkbox.Root
      checked={checked}
      className={cn(
        "grid size-[18px] shrink-0 place-items-center rounded-[5px] border-[1.5px] border-border-strong bg-surface text-white outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary",
        className,
      )}
      {...props}
    >
      <Checkbox.Indicator>{checked === "indeterminate" ? <Minus className="size-3" strokeWidth={3} /> : <Check className="size-3" strokeWidth={3} />}</Checkbox.Indicator>
    </Checkbox.Root>
  )
}

// Rows only move up and down.
const vertical: Modifier = ({ transform }) => ({ ...transform, x: 0 })

/** A lesson in the export list: drag it by its handle to change the skill's lesson order. */
function ExportRow({
  note,
  number,
  included,
  disabled,
  onToggle,
}: {
  note: NoteSummaryDTO
  number?: number
  included: boolean
  disabled: boolean
  onToggle: (on: boolean) => void
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: note.id, disabled })
  const tracker = note.kind === "tracker"
  const id = `export-${note.id}`
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("relative flex items-center gap-1 rounded-lg bg-surface", isDragging && "z-10 shadow-pop ring-1 ring-border")}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Move “${note.title}”`}
        title="Drag to reorder"
        className="grid h-8 w-6 shrink-0 cursor-grab touch-none place-items-center rounded-md text-fg-3 outline-none transition-colors hover:bg-surface-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-[var(--ring)] active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
      >
        <GripVertical className="size-3.5" />
      </button>
      <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg py-1.5 pl-1 pr-2 transition-colors hover:bg-surface-2">
        <Tick id={id} checked={included} onCheckedChange={onToggle} disabled={disabled} />
        <span className="grid w-6 shrink-0 place-items-center font-mono text-xs font-semibold tabular-nums text-fg-3">
          {tracker ? <ListChecks className="size-4 text-primary-ink" aria-label="Index tracker" /> : padLesson(number ?? 0)}
        </span>
        <span className={cn("min-w-0 flex-1 truncate text-sm", !included && "text-fg-3")}>{note.title}</span>
        <span className="shrink-0 text-xs tabular-nums text-fg-3">
          {tracker ? `${progressPercent(note.progress ?? { total: 0, done: 0 })}% done` : `${note.stats.readingMinutes} min`}
        </span>
      </label>
    </li>
  )
}

function OptionRow({ label, hint, checked, onChange, disabled }: { label: string; hint: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cn("flex cursor-pointer items-start justify-between gap-4 py-2.5", disabled && "cursor-default opacity-50")}>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs leading-relaxed text-fg-3">{hint}</span>
      </span>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={label} className="mt-0.5" />
    </label>
  )
}

/**
 * Exports a skill's lessons — all or some, in lesson order — as one PDF. Dragging a lesson here
 * changes the skill's lesson order, so the PDF and the app always agree.
 */
export function ExportPdfDialog({ skill, open, onOpenChange }: { skill: SkillDTO; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { lessons, move } = useLessonOrder(skill.id, open)
  const features = useFeatures()
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 3 } }),
    useSensor(TouchSensor, { activationConstraint: { distance: 3 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  // Drag announcements must live inside the dialog: a modal hides everything outside it from screen readers.
  const [liveRegion, setLiveRegion] = useState<HTMLDivElement | null>(null)
  const [stored, setStored] = useStoredState<Partial<PdfOptions>>(PDF_OPTIONS_KEY, DEFAULT_PDF_OPTIONS)
  const options = pdfOptionsOf(stored)
  const setOption = <K extends keyof PdfOptions>(key: K, value: PdfOptions[K]) => setStored({ ...options, [key]: value })
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set())
  const [status, setStatus] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)

  useEffect(() => setExcluded(new Set()), [skill.id])

  const numbers = useMemo(() => lessonNumbers(lessons ?? []), [lessons])
  const ids = useMemo(() => (lessons ?? []).map((n) => n.id), [lessons])
  const titleOf = (id: UniqueIdentifier) => lessons?.find((n) => n.id === id)?.title ?? "lesson"
  const selected = (lessons ?? []).filter((n) => !excluded.has(n.id))
  const all = lessons?.length ?? 0
  const busy = status !== null
  const minutes = selected.reduce((sum, n) => sum + (n.kind === "tracker" ? 0 : n.stats.readingMinutes), 0)

  const toggle = (id: string, on: boolean) =>
    setExcluded((prev) => {
      const next = new Set(prev)
      if (on) next.delete(id)
      else next.add(id)
      return next
    })

  const close = (next: boolean) => {
    if (!next) abort.current?.abort()
    onOpenChange(next)
  }

  const run = async () => {
    const controller = new AbortController()
    abort.current = controller
    const { signal } = controller
    try {
      setStatus("Loading lessons…")
      const { exportPdf, fetchNotes } = await import("./pdf-export")
      const notes = await fetchNotes(
        selected.map((n) => n.id),
        { signal, onProgress: (done, total) => setStatus(stageLabel({ stage: "notes", done, total })) },
      )
      const result = await exportPdf(
        { scope: "skill", title: skill.name, skill, lessons: notes.map((note) => ({ note, number: numbers.get(note.id) ?? null })), options },
        { signal, onProgress: (stage) => setStatus(stageLabel(stage)) },
      )
      if (signal.aborted) return
      downloadBlob(`${safeFilename(skill.name)}.pdf`, result.blob)
      toast.success("PDF downloaded", { description: `${plural(result.pages, "page")} · ${plural(notes.length, "item")} from ${skill.name}` })
      warnAboutExport(result)
      onOpenChange(false)
    } catch (err) {
      if (!signal.aborted) toast.error(`Couldn't create the PDF. ${errorMessage(err)}`)
    } finally {
      if (abort.current === controller) abort.current = null
      setStatus(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent size="lg" className="p-5 sm:p-6">
        <DialogHeader
          icon={<FileDown />}
          title={`Export “${skill.name}” as PDF`}
          description="One PDF with every lesson you pick, in your lesson order."
        />

        <div ref={setLiveRegion} className="overflow-hidden rounded-xl border border-border">
          <div className="flex items-center gap-3 border-b border-border bg-surface-2 px-3 py-2">
            <Tick
              checked={all > 0 && selected.length === all ? true : selected.length ? "indeterminate" : false}
              onCheckedChange={(on) => setExcluded(on ? new Set() : new Set((lessons ?? []).map((n) => n.id)))}
              disabled={busy || !all}
              aria-label="Select all lessons"
            />
            <span className="flex-1 text-[13px] font-medium text-fg-2">
              {lessons ? `${selected.length} of ${plural(all, "item")} selected` : "Loading lessons…"}
            </span>
            {all > 1 && (
              <span className="flex items-center gap-1 text-xs text-fg-3 max-sm:hidden">
                <GripVertical className="size-3.5" /> Drag to reorder
              </span>
            )}
          </div>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[vertical]}
            accessibility={{ container: liveRegion ?? undefined, announcements: lessonAnnouncements(ids, titleOf), screenReaderInstructions: DRAG_INSTRUCTIONS }}
            onDragEnd={({ active, over }) => {
              if (!over || active.id === over.id) return
              const from = ids.indexOf(String(active.id))
              const to = ids.indexOf(String(over.id))
              if (from >= 0 && to >= 0) move(arrayMove(ids, from, to))
            }}
          >
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
              <ol className="max-h-[min(300px,40dvh)] overflow-y-auto p-1.5" aria-label="Lessons to export">
                {!lessons
                  ? Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="m-1 h-9 rounded-lg" />)
                  : lessons.map((n) => (
                      <ExportRow
                        key={n.id}
                        note={n}
                        number={numbers.get(n.id)}
                        included={!excluded.has(n.id)}
                        disabled={busy}
                        onToggle={(on) => toggle(n.id, on)}
                      />
                    ))}
                {lessons && !lessons.length && <li className="px-3 py-6 text-center text-sm text-fg-3">This skill has no notes yet.</li>}
              </ol>
            </SortableContext>
          </DndContext>
        </div>

        <div className="mt-4 divide-y divide-border">
          <OptionRow
            label="Cover page & contents"
            hint="A title page, then every lesson with its page number — click one to jump there."
            checked={options.cover}
            onChange={(v) => setOption("cover", v)}
            disabled={busy}
          />
          <OptionRow label="Key takeaways" hint="The summary box at the top of each lesson." checked={options.takeaways} onChange={(v) => setOption("takeaways", v)} disabled={busy} />
          {features.flashcards && (
            <OptionRow label="Flashcards" hint="Each lesson's questions and answers, after the note." checked={options.flashcards} onChange={(v) => setOption("flashcards", v)} disabled={busy} />
          )}
          <OptionRow
            label="Start each lesson on a new page"
            hint="Off packs lessons one after another to save paper."
            checked={options.newPage}
            onChange={(v) => setOption("newPage", v)}
            disabled={busy}
          />
          <div className="flex items-center justify-between gap-4 py-2.5">
            <span className="text-sm font-medium">Paper size</span>
            <Segmented<PaperSize>
              size="sm"
              value={options.paper}
              onChange={(v) => !busy && setOption("paper", v)}
              ariaLabel="Paper size"
              options={[
                { value: "A4", label: "A4" },
                { value: "LETTER", label: "US Letter" },
              ]}
            />
          </div>
        </div>

        <DialogFooter className="items-center sm:justify-between">
          <div className="flex min-h-5 items-center gap-2 text-[13px] text-fg-3" aria-live="polite">
            {busy ? (
              <>
                <Spinner className="size-3.5" /> {status}
              </>
            ) : selected.length ? (
              <span>
                {plural(selected.length, "item")}
                {minutes ? ` · about ${minutes} min of reading` : ""}
              </span>
            ) : null}
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="ghost" onClick={() => (busy ? abort.current?.abort() : close(false))}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void run()} loading={busy} disabled={busy || !selected.length}>
              {!busy && <FileDown />} Download PDF
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
