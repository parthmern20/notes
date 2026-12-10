"use client"

import { useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react"
import { Reorder, useDragControls } from "motion/react"
import { toast } from "sonner"
import { ArrowDown, ArrowUp, ClipboardPaste, GripVertical, Heading, ListChecks, ListOrdered, Plus, Type, X } from "lucide-react"
import { checklistProgress, newChecklistId, numberedTopics, parseChecklistText, TRACKER_MAX_ITEMS, TRACKER_TITLE_MAX, type ParsedItem } from "@/lib/tracker"
import type { ChecklistItemDTO, ChecklistItemType } from "@/lib/types"
import { cn, plural } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, Tooltip } from "@/components/ui/overlays"
import { Card, CardHeader, Field, Input, Textarea } from "@/components/ui/primitives"

export interface EditableTopic {
  id: string
  type: ChecklistItemType
  title: string
  done: boolean
}

export const toEditableTopics = (items: ChecklistItemDTO[] = []): EditableTopic[] =>
  items.map(({ id, type, title, done }) => ({ id, type, title, done }))

const fromParsed = (items: ParsedItem[]): EditableTopic[] => items.map((i) => ({ ...i, id: newChecklistId() }))

function EditorRow({
  item,
  index,
  count,
  register,
  onTitle,
  onDone,
  onType,
  onRemove,
  onMove,
  onKeyDown,
  onPaste,
}: {
  item: EditableTopic
  index: number
  count: number
  register: (el: HTMLInputElement | null) => void
  onTitle: (title: string) => void
  onDone: () => void
  onType: () => void
  onRemove: () => void
  onMove: (by: -1 | 1) => void
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void
  onPaste: (e: ClipboardEvent<HTMLInputElement>) => void
}) {
  const drag = useDragControls()
  const section = item.type === "section"
  return (
    <Reorder.Item
      value={item.id}
      dragListener={false}
      dragControls={drag}
      as="li"
      className={cn(
        "group relative flex items-center gap-1.5 rounded-xl bg-surface pr-1 transition-colors focus-within:bg-surface-2 hover:bg-surface-2",
        section && "mt-2 first:mt-0",
      )}
    >
      <button
        type="button"
        aria-label="Drag to reorder"
        onPointerDown={(e) => drag.start(e)}
        className="grid h-9 w-6 shrink-0 cursor-grab touch-none place-items-center text-fg-3 opacity-40 transition-opacity active:cursor-grabbing group-hover:opacity-100 sm:opacity-0"
      >
        <GripVertical className="size-4" />
      </button>
      {section ? (
        <span className="grid size-5 shrink-0 place-items-center text-primary-ink" title="Section">
          <Heading className="size-4" />
        </span>
      ) : (
        <button
          type="button"
          role="checkbox"
          aria-checked={item.done}
          aria-label={item.done ? "Mark as not done" : "Mark as done"}
          onClick={onDone}
          className={cn(
            "grid size-5 shrink-0 place-items-center rounded-md border-2 transition-colors",
            item.done ? "border-success bg-success text-white" : "border-border-strong hover:border-primary",
          )}
        >
          {item.done && (
            <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden>
              <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </button>
      )}
      <input
        ref={register}
        value={item.title}
        maxLength={TRACKER_TITLE_MAX}
        onChange={(e) => onTitle(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        placeholder={section ? "Section name" : "Topic"}
        aria-label={`${section ? "Section" : "Topic"} ${index + 1}`}
        className={cn(
          "h-9 min-w-0 flex-1 bg-transparent px-1.5 text-sm text-fg outline-none placeholder:text-fg-3",
          section && "text-[15px] font-semibold tracking-tight",
          item.done && "text-fg-3 line-through decoration-fg-3/40",
        )}
      />
      <div className="flex shrink-0 items-center opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
        <Tooltip content={section ? "Make it a topic" : "Make it a section heading"}>
          <button type="button" onClick={onType} aria-label={section ? "Make it a topic" : "Make it a section heading"} className="grid size-7 place-items-center rounded-md text-fg-3 hover:bg-surface-3 hover:text-fg">
            {section ? <Type className="size-3.5" /> : <Heading className="size-3.5" />}
          </button>
        </Tooltip>
        <Tooltip content="Move up" shortcut="Alt ↑">
          <button type="button" onClick={() => onMove(-1)} disabled={index === 0} aria-label="Move up" className="hidden size-7 place-items-center rounded-md text-fg-3 hover:bg-surface-3 hover:text-fg disabled:opacity-30 sm:grid">
            <ArrowUp className="size-3.5" />
          </button>
        </Tooltip>
        <Tooltip content="Move down" shortcut="Alt ↓">
          <button type="button" onClick={() => onMove(1)} disabled={index === count - 1} aria-label="Move down" className="hidden size-7 place-items-center rounded-md text-fg-3 hover:bg-surface-3 hover:text-fg disabled:opacity-30 sm:grid">
            <ArrowDown className="size-3.5" />
          </button>
        </Tooltip>
        <Tooltip content="Remove">
          <button type="button" onClick={onRemove} aria-label="Remove" className="grid size-7 place-items-center rounded-md text-fg-3 hover:bg-[color-mix(in_oklab,var(--danger)_10%,transparent)] hover:text-danger-ink">
            <X className="size-3.5" />
          </button>
        </Tooltip>
      </div>
    </Reorder.Item>
  )
}

function PasteDialog({ open, onOpenChange, onAdd }: { open: boolean; onOpenChange: (open: boolean) => void; onAdd: (items: ParsedItem[]) => void }) {
  const [text, setText] = useState("")
  const parsed = useMemo(() => parseChecklistText(text), [text])
  const sections = parsed.filter((i) => i.type === "section").length
  const topics = parsed.length - sections
  const ticked = parsed.filter((i) => i.done).length
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader
          icon={<ClipboardPaste />}
          title="Paste the course's contents"
          description="One topic per line. Lines starting with # — or like “Section 2: …”, “Module 3”, “Week 1” — become sections. “- [x] Topic” is added as done."
        />
        <Textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={12}
          className="font-mono text-[13px]"
          placeholder={"Section 1: Getting started\nWelcome to the course\nInstalling the tools\n\nSection 2: Core concepts\nHow it works\n- [x] Your first project"}
          aria-label="Course contents"
        />
        <p className="mt-2 text-xs text-fg-3" aria-live="polite">
          {parsed.length
            ? `${plural(topics, "topic")}${sections ? ` in ${plural(sections, "section")}` : ""}${ticked ? ` · ${ticked} already done` : ""}`
            : "Nothing to add yet."}
        </p>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!parsed.length}
            onClick={() => {
              onAdd(parsed)
              setText("")
              onOpenChange(false)
            }}
          >
            <Plus /> Add {parsed.length ? plural(parsed.length, "item") : "items"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function NumberedDialog({ open, onOpenChange, onAdd }: { open: boolean; onOpenChange: (open: boolean) => void; onAdd: (items: ParsedItem[]) => void }) {
  const [count, setCount] = useState("20")
  const [prefix, setPrefix] = useState("Lecture")
  const [start, setStart] = useState("1")
  const n = Math.min(TRACKER_MAX_ITEMS, Math.max(0, Number.parseInt(count, 10) || 0))
  const from = Math.max(0, Number.parseInt(start, 10) || 0)
  const label = prefix.trim() || "Topic"
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader icon={<ListOrdered />} title="Add numbered topics" description="Know how many topics the course has? Add them all at once and rename any later." />
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!n) return
            onAdd(numberedTopics(n, prefix, from))
            onOpenChange(false)
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <Field label="How many" htmlFor="numbered-count">
              <Input id="numbered-count" type="number" inputMode="numeric" min={1} max={TRACKER_MAX_ITEMS} value={count} onChange={(e) => setCount(e.target.value)} autoFocus />
            </Field>
            <Field label="Start at" htmlFor="numbered-start">
              <Input id="numbered-start" type="number" inputMode="numeric" min={0} value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
          </div>
          <Field label="Name" htmlFor="numbered-prefix">
            <Input id="numbered-prefix" value={prefix} maxLength={60} onChange={(e) => setPrefix(e.target.value)} placeholder="Lecture" />
          </Field>
          <p className="rounded-xl bg-surface-2 px-3 py-2 text-sm text-fg-2">
            {n ? (
              <>
                {label} {from}
                {n > 1 && <>, {label} {from + 1}</>}
                {n > 2 && <> … {label} {from + n - 1}</>}
              </>
            ) : (
              <span className="text-fg-3">Enter how many topics to add.</span>
            )}
          </p>
          <DialogFooter className="mt-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!n}>
              <Plus /> Add {n ? plural(n, "topic") : "topics"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Builds an index tracker's list: sections and the topics under them. */
export function TrackerEditor({ items, onChange }: { items: EditableTopic[]; onChange: (items: EditableTopic[]) => void }) {
  const inputs = useRef(new Map<string, HTMLInputElement>())
  const addRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState("")
  const [dialog, setDialog] = useState<"paste" | "numbered" | null>(null)
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const progress = checklistProgress(items)
  const sections = items.length - progress.total

  const focus = (id: string | undefined, atEnd = true) =>
    requestAnimationFrame(() => {
      const el = id ? inputs.current.get(id) : addRef.current
      el?.focus()
      if (el && atEnd) el.setSelectionRange(el.value.length, el.value.length)
    })

  /** Inserts items at `index` (default: the end), keeping within the size limit. */
  const insert = (added: EditableTopic[], index = items.length) => {
    const room = TRACKER_MAX_ITEMS - items.length
    if (room <= 0) {
      toast.error(`A tracker can hold up to ${TRACKER_MAX_ITEMS.toLocaleString("en")} items`)
      return []
    }
    const kept = added.slice(0, room)
    if (kept.length < added.length) toast.warning(`Added the first ${kept.length} — a tracker holds up to ${TRACKER_MAX_ITEMS.toLocaleString("en")} items`)
    onChange([...items.slice(0, index), ...kept, ...items.slice(index)])
    return kept
  }

  const update = (id: string, patch: Partial<EditableTopic>) => onChange(items.map((i) => (i.id === id ? { ...i, ...patch } : i)))
  const remove = (index: number) => {
    const next = items[index + 1] ?? items[index - 1]
    onChange(items.filter((_, i) => i !== index))
    focus(next?.id)
  }
  const move = (index: number, by: -1 | 1) => {
    const to = index + by
    if (to < 0 || to >= items.length) return
    const next = [...items]
    ;[next[index], next[to]] = [next[to], next[index]]
    onChange(next)
    focus(items[index].id)
  }

  const onRowKeyDown = (index: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    const item = items[index]
    if (e.key === "Enter") {
      e.preventDefault()
      // New topic straight after this row, so a long list can be typed without the mouse.
      const [added] = insert([{ id: newChecklistId(), type: "topic", title: "", done: false }], index + 1)
      if (added) focus(added.id)
    } else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault()
      move(index, e.key === "ArrowUp" ? -1 : 1)
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const target = items[index + (e.key === "ArrowUp" ? -1 : 1)]
      if (target || e.key === "ArrowDown") {
        e.preventDefault()
        focus(target?.id)
      }
    } else if (e.key === "Backspace" && !item.title) {
      e.preventDefault()
      remove(index)
    }
  }

  // Pasting several lines into a row adds them all after it (replacing the row if it's empty).
  const onRowPaste = (index: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text")
    if (!/\r?\n/.test(text.trim())) return
    e.preventDefault()
    const parsed = fromParsed(parseChecklistText(text))
    if (!parsed.length) return
    const empty = !items[index].title.trim()
    const base = empty ? items.filter((_, i) => i !== index) : items
    const at = empty ? index : index + 1
    const room = TRACKER_MAX_ITEMS - base.length
    const kept = parsed.slice(0, Math.max(0, room))
    onChange([...base.slice(0, at), ...kept, ...base.slice(at)])
    toast.success(`Added ${plural(kept.length, "item")}`)
    focus(kept.at(-1)?.id)
  }

  const addFromDraft = () => {
    const title = draft.trim()
    if (!title) return
    insert([{ id: newChecklistId(), type: "topic", title, done: false }])
    setDraft("")
  }

  return (
    <Card>
      <CardHeader
        icon={<ListChecks />}
        title="Course topics"
        description="List every topic in the course, grouped into sections if it has them. Tick them off on the tracker page as you finish."
        action={
          items.length > 0 && (
            <span className="whitespace-nowrap text-xs tabular-nums text-fg-3">
              {plural(progress.total, "topic")}
              {sections > 0 && ` · ${plural(sections, "section")}`}
            </span>
          )
        }
      />
      <div className="p-3 sm:p-4">
        {items.length > 0 ? (
          <Reorder.Group axis="y" as="ul" values={items.map((i) => i.id)} onReorder={(ids: string[]) => onChange(ids.map((id) => byId.get(id)!))} className="grid gap-0.5">
            {items.map((item, index) => (
              <EditorRow
                key={item.id}
                item={item}
                index={index}
                count={items.length}
                register={(el) => {
                  if (el) inputs.current.set(item.id, el)
                  else inputs.current.delete(item.id)
                }}
                onTitle={(title) => update(item.id, { title })}
                onDone={() => update(item.id, { done: !item.done })}
                onType={() => update(item.id, { type: item.type === "section" ? "topic" : "section", done: false })}
                onRemove={() => remove(index)}
                onMove={(by) => move(index, by)}
                onKeyDown={onRowKeyDown(index)}
                onPaste={onRowPaste(index)}
              />
            ))}
          </Reorder.Group>
        ) : (
          <div className="rounded-xl border border-dashed border-border-strong px-4 py-6 text-center text-sm text-fg-3">
            No topics yet. Type the first one below, paste the course&apos;s contents, or add numbered topics.
          </div>
        )}

        <div className="mt-2 flex items-center gap-1.5 rounded-xl border border-dashed border-border-strong bg-surface pl-3 pr-1 focus-within:border-primary focus-within:ring-4 focus-within:ring-[var(--primary-soft)]">
          <Plus className="size-4 shrink-0 text-fg-3" />
          <input
            ref={addRef}
            data-tracker-add
            value={draft}
            maxLength={TRACKER_TITLE_MAX}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                addFromDraft()
              } else if (e.key === "ArrowUp" && !draft && items.length) {
                e.preventDefault()
                focus(items.at(-1)!.id)
              }
            }}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text")
              if (!/\r?\n/.test(text.trim())) return
              e.preventDefault()
              const added = insert(fromParsed(parseChecklistText(text)))
              if (added.length) toast.success(`Added ${plural(added.length, "item")}`)
            }}
            placeholder="Add a topic and press Enter — or paste the course's contents"
            aria-label="Add a topic"
            className="h-10 min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-3"
          />
          <Button size="sm" variant="soft" onClick={addFromDraft} disabled={!draft.trim()}>
            Add
          </Button>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              const [added] = insert([{ id: newChecklistId(), type: "section", title: "", done: false }])
              if (added) focus(added.id)
            }}
          >
            <Heading /> Add section
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setDialog("paste")}>
            <ClipboardPaste /> Paste a list
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setDialog("numbered")}>
            <ListOrdered /> Numbered topics
          </Button>
        </div>
      </div>

      <PasteDialog open={dialog === "paste"} onOpenChange={(o) => setDialog(o ? "paste" : null)} onAdd={(parsed) => insert(fromParsed(parsed))} />
      <NumberedDialog open={dialog === "numbered"} onOpenChange={(o) => setDialog(o ? "numbered" : null)} onAdd={(parsed) => insert(fromParsed(parsed))} />
    </Card>
  )
}
