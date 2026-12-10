"use client"

import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react"
import { createPortal } from "react-dom"
import {
  closestCenter,
  defaultDropAnimationSideEffects,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DropAnimation,
  type UniqueIdentifier,
} from "@dnd-kit/core"
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { GripHorizontal, GripVertical } from "lucide-react"
import { useReducedMotion } from "motion/react"
import { useMounted } from "@/lib/client/hooks"
import type { NoteSummaryDTO } from "@/lib/types"
import { cn } from "@/lib/utils"
import { Stagger, StaggerItem } from "@/components/motion/motion"
import { usePreferences } from "@/components/providers"
import { NoteCard } from "./note-card"

export interface LessonMove {
  /** The whole order after the move, first to last. */
  ids: string[]
  id: string
  from: number
  to: number
}

type Listeners = Record<string, ((event: SyntheticEvent) => void) | undefined> | undefined

export const DRAG_INSTRUCTIONS = {
  draggable: "To move a lesson, press Space, use the arrow keys to choose its new place, then press Space again. Press Escape to cancel.",
}

/** Screen-reader messages while a lesson is dragged. */
export function lessonAnnouncements(ids: readonly string[], titleOf: (id: UniqueIdentifier) => string): Announcements {
  const at = (id: UniqueIdentifier) => ids.indexOf(String(id)) + 1
  return {
    onDragStart: ({ active }) => `Picked up “${titleOf(active.id)}”, lesson position ${at(active.id)} of ${ids.length}.`,
    onDragOver: ({ active, over }) => (over ? `“${titleOf(active.id)}” moves to position ${at(over.id)} of ${ids.length}.` : `“${titleOf(active.id)}” is outside the list.`),
    onDragEnd: ({ active, over }) => (over ? `Dropped “${titleOf(active.id)}” at position ${at(over.id)} of ${ids.length}.` : `Dropped “${titleOf(active.id)}”.`),
    onDragCancel: ({ active }) => `Cancelled. “${titleOf(active.id)}” is back in place.`,
  }
}

/** True when animations should be skipped (the app's setting or the system's). */
export function useReduceMotion() {
  const { reduceMotion } = usePreferences()
  return reduceMotion || Boolean(useReducedMotion())
}

// The lifted card glides into its new slot; the slot it fills stays hidden until it lands.
const dropAnimation: DropAnimation = {
  duration: 260,
  easing: "cubic-bezier(0.25, 1, 0.5, 1)",
  sideEffects: defaultDropAnimationSideEffects({ className: { dragOverlay: "is-dropping" }, styles: { active: { opacity: "0" } } }),
}

function SortableCard({ note, layout, lesson }: { note: NoteSummaryDTO; layout: "grid" | "row"; lesson?: number }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: note.id })
  const on = listeners as Listeners
  const handle = useRef<HTMLButtonElement | null>(null)
  const fromHandle = (e: SyntheticEvent) => Boolean(handle.current?.contains(e.target as Node))
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("group/drag relative h-full select-none", isDragging && "lesson-slot")}
      // A mouse can pick up the whole card (after a few pixels, so a click still opens it);
      // touch and the keyboard use the handle, which keeps scrolling and links working.
      onMouseDown={on?.onMouseDown}
      onTouchStart={(e) => fromHandle(e) && on?.onTouchStart?.(e)}
      onKeyDown={(e) => fromHandle(e) && on?.onKeyDown?.(e)}
      onDragStart={(e) => e.preventDefault()}
    >
      <NoteCard note={note} layout={layout} lesson={lesson} />
      <button
        ref={(el) => {
          handle.current = el
          setActivatorNodeRef(el)
        }}
        type="button"
        {...attributes}
        aria-label={`Move “${note.title}”`}
        title="Drag to reorder"
        className={cn(
          "absolute z-10 grid cursor-grab touch-none place-items-center text-fg-3 opacity-0 outline-none transition-[opacity,color,background-color] hover:text-fg focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--ring)] active:cursor-grabbing group-hover/drag:opacity-100 pointer-coarse:opacity-100",
          layout === "grid"
            ? "left-1/2 top-0 h-5 w-10 -translate-x-1/2 -translate-y-1/2 rounded-full border border-border bg-surface shadow-soft pointer-coarse:h-7 pointer-coarse:w-14 [&_svg]:size-3.5"
            : "left-0 top-1/2 h-9 w-4 -translate-y-1/2 rounded-md hover:bg-surface-2 [&_svg]:size-3.5",
        )}
      >
        {layout === "grid" ? <GripHorizontal /> : <GripVertical />}
      </button>
    </div>
  )
}

/** The card under the pointer while dragging: it lifts and tilts, then settles as it drops. */
function LiftedCard({ note, layout, lesson }: { note: NoteSummaryDTO; layout: "grid" | "row"; lesson?: number }) {
  const [lifted, setLifted] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setLifted(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <div
      className={cn(
        "lesson-lift h-full cursor-grabbing [&_a]:pointer-events-none",
        layout === "grid" ? "rounded-2xl" : "lesson-lift--row rounded-xl border border-border bg-surface",
        lifted && "is-lifted",
      )}
    >
      <NoteCard note={note} layout={layout} lesson={lesson} />
    </div>
  )
}

/**
 * Lesson cards you can drag into a new order — the grid reflows around the card as it moves.
 * `onMove` gets the new order when a card is dropped somewhere new.
 */
export function SortableLessonGrid({
  notes,
  layout,
  numbers,
  onMove,
  className,
}: {
  notes: NoteSummaryDTO[]
  layout: "grid" | "row"
  numbers: Map<string, number>
  onMove: (move: LessonMove) => void
  className?: string
}) {
  const mounted = useMounted()
  const reduce = useReduceMotion()
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const [activeId, setActiveId] = useState<string | null>(null)
  const droppedAt = useRef(0)
  const ids = useMemo(() => notes.map((n) => n.id), [notes])
  const byId = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes])
  const titleOf = (id: UniqueIdentifier) => byId.get(String(id))?.title ?? "lesson"
  const active = activeId ? byId.get(activeId) : undefined

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={{ announcements: lessonAnnouncements(ids, titleOf), screenReaderInstructions: DRAG_INSTRUCTIONS }}
      onDragStart={({ active: picked, activatorEvent }) => {
        setActiveId(String(picked.id))
        if (typeof TouchEvent !== "undefined" && activatorEvent instanceof TouchEvent) navigator.vibrate?.(8)
      }}
      onDragCancel={() => {
        setActiveId(null)
        droppedAt.current = Date.now()
      }}
      onDragEnd={({ active: dropped, over }) => {
        setActiveId(null)
        droppedAt.current = Date.now()
        if (!over || dropped.id === over.id) return
        const from = ids.indexOf(String(dropped.id))
        const to = ids.indexOf(String(over.id))
        if (from >= 0 && to >= 0) onMove({ ids: arrayMove(ids, from, to), id: String(dropped.id), from, to })
      }}
    >
      <SortableContext items={ids} strategy={layout === "grid" ? rectSortingStrategy : verticalListSortingStrategy}>
        <Stagger
          className={className}
          // The mouse-up that ends a drag mustn't also open the card underneath.
          onClickCapture={(e) => {
            if (Date.now() - droppedAt.current < 300) {
              e.preventDefault()
              e.stopPropagation()
            }
          }}
        >
          {notes.map((n) => (
            <StaggerItem key={n.id}>
              <SortableCard note={n} layout={layout} lesson={numbers.get(n.id)} />
            </StaggerItem>
          ))}
        </Stagger>
      </SortableContext>
      {mounted &&
        createPortal(
          <DragOverlay dropAnimation={reduce ? null : dropAnimation} zIndex={60}>
            {active ? <LiftedCard note={active} layout={layout} lesson={numbers.get(active.id)} /> : null}
          </DragOverlay>,
          document.body,
        )}
    </DndContext>
  )
}
