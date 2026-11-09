"use client"

import { useEffect, useRef, useState } from "react"
import { AnimatePresence, motion } from "motion/react"
import { Bookmark, CircleCheck, FileText, HardDriveDownload, RefreshCw, ScanSearch, Upload, X, Zap } from "lucide-react"
import { cancelPdfUpload, dismissPdfUpload, type PdfUploadState } from "@/lib/client/pdf"
import { formatBytes } from "@/lib/pdf"
import { cn } from "@/lib/utils"
import { Button, Spinner } from "@/components/ui/button"
import { Badge, Card } from "@/components/ui/primitives"

/** True while files are dragged over the window; calls `onFile` with the first dropped file. */
export function useWindowFileDrop(onFile: (file: File) => void, enabled = true) {
  const [dragging, setDragging] = useState(false)
  const onFileRef = useRef(onFile)
  onFileRef.current = onFile

  useEffect(() => {
    if (!enabled) return
    let depth = 0
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files")
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth++
      setDragging(true)
    }
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = "copy"
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (!depth) setDragging(false)
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      const file = e.dataTransfer?.files[0]
      if (file) onFileRef.current(file)
    }
    window.addEventListener("dragenter", enter)
    window.addEventListener("dragover", over)
    window.addEventListener("dragleave", leave)
    window.addEventListener("drop", drop)
    return () => {
      window.removeEventListener("dragenter", enter)
      window.removeEventListener("dragover", over)
      window.removeEventListener("dragleave", leave)
      window.removeEventListener("drop", drop)
      setDragging(false)
    }
  }, [enabled])

  return dragging
}

/** A stack of pages that floats while idle and fans out when a file is dragged over. */
function PagesIllustration({ active }: { active: boolean }) {
  const sheets = [
    { rotate: -9, x: -26, y: 6, fanRotate: -18, fanX: -48 },
    { rotate: 7, x: 24, y: 4, fanRotate: 16, fanX: 46 },
    { rotate: 0, x: 0, y: 0, fanRotate: 0, fanX: 0 },
  ]
  return (
    <motion.div
      aria-hidden
      className="relative h-36 w-32"
      animate={active ? { y: -6, scale: 1.04 } : { y: [0, -6, 0] }}
      transition={active ? { type: "spring", stiffness: 300, damping: 20 } : { duration: 5, repeat: Infinity, ease: "easeInOut" }}
    >
      {sheets.map((s, i) => (
        <motion.div
          key={i}
          className={cn(
            "absolute inset-0 rounded-xl border border-border bg-surface shadow-card",
            i === 2 && "shadow-pop",
          )}
          initial={false}
          animate={{ rotate: active ? s.fanRotate : s.rotate, x: active ? s.fanX : s.x, y: s.y }}
          transition={{ type: "spring", stiffness: 260, damping: 18 }}
        >
          {i === 2 && (
            <div className="absolute inset-x-4 top-5 grid gap-2">
              <div className="h-2 w-3/4 rounded-full bg-surface-3" />
              <div className="h-1.5 rounded-full bg-surface-3" />
              <div className="h-1.5 w-5/6 rounded-full bg-surface-3" />
              <div className="h-1.5 w-2/3 rounded-full bg-surface-3" />
              <div className="mt-2 h-8 rounded-md bg-primary-soft" />
            </div>
          )}
          {i === 2 && (
            <span className="absolute -bottom-2 -right-3 rounded-lg bg-[#e5484d] px-2 py-0.5 text-[11px] font-bold tracking-wide text-white shadow-[0_8px_18px_-6px_rgb(229_72_77/0.7)]">
              PDF
            </span>
          )}
        </motion.div>
      ))}
    </motion.div>
  )
}

const FEATURES = [
  { icon: <Zap />, title: "Opens fast", text: "Loads just the pages you're reading — no waiting for the whole file." },
  { icon: <HardDriveDownload />, title: "Saved on this device", text: "After the first read it opens instantly, without downloading again." },
  { icon: <Bookmark />, title: "Remembers your page", text: "Pick up where you stopped, on any device." },
  { icon: <ScanSearch />, title: "Search, zoom & outline", text: "Find any word, jump between chapters, read in focus mode." },
]

/** The empty state: drag a PDF in or browse for one. */
export function PdfDropzone({ dragging, onBrowse }: { dragging: boolean; onBrowse: () => void }) {
  return (
    <Card className="relative overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
        <div className="absolute -left-24 -top-28 size-96 animate-float rounded-full bg-[radial-gradient(circle,rgb(124_108_255/0.32),transparent_65%)] blur-2xl" />
        <div className="absolute -bottom-32 right-0 size-96 animate-float rounded-full bg-[radial-gradient(circle,rgb(229_72_77/0.16),transparent_65%)] blur-2xl [animation-delay:-3s]" />
      </div>
      <div className="relative grid items-center gap-10 p-6 sm:p-10 lg:grid-cols-[1.05fr_0.95fr] lg:p-12">
        <div>
          <Badge tone="primary">
            <FileText /> PDF reader
          </Badge>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight sm:text-[32px] sm:leading-tight">
            Read your lecture PDF <span className="text-gradient">right next to your notes</span>
          </h1>
          <p className="mt-3 max-w-lg text-[15px] leading-relaxed text-fg-3">
            Upload one PDF — slides, a textbook chapter, past papers — and read it here. Uploading another PDF replaces it.
          </p>
          <ul className="mt-7 grid gap-3 sm:grid-cols-2">
            {FEATURES.map((f) => (
              <li key={f.title} className="flex gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-ink [&_svg]:size-[18px]">{f.icon}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{f.title}</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-fg-3">{f.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <motion.button
          type="button"
          onClick={onBrowse}
          animate={{ scale: dragging ? 1.02 : 1 }}
          transition={{ type: "spring", stiffness: 300, damping: 22 }}
          className={cn(
            "group relative flex min-h-80 flex-col items-center justify-center gap-6 rounded-2xl border-2 border-dashed px-6 py-10 text-center outline-none transition-[border-color,background-color,box-shadow] duration-200 focus-visible:ring-4 focus-visible:ring-[var(--primary-soft)]",
            dragging
              ? "border-primary bg-primary-soft shadow-glow"
              : "border-border-strong bg-[color-mix(in_oklab,var(--surface)_70%,transparent)] hover:border-primary hover:bg-primary-soft/60",
          )}
        >
          <PagesIllustration active={dragging} />
          <div>
            <div className="text-base font-semibold">{dragging ? "Drop it to upload" : "Drop a PDF here"}</div>
            <div className="mt-1 text-sm text-fg-3">
              or <span className="font-medium text-primary-ink underline decoration-primary-ink/30 underline-offset-4 group-hover:decoration-primary-ink">browse your files</span>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-fg-3">
            <span className="rounded-full border border-border bg-surface px-2 py-0.5 font-medium">PDF</span>
            up to 50 MB · one PDF at a time
          </div>
        </motion.button>
      </div>
    </Card>
  )
}

/** Full-window overlay shown while a file is dragged over the reader. */
export function PdfDropOverlay({ dragging, replacing }: { dragging: boolean; replacing: string | null }) {
  return (
    <AnimatePresence>
      {dragging && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="pointer-events-none fixed inset-0 z-[60] grid place-items-center bg-[rgb(6_8_16/0.55)] p-6 backdrop-blur-sm"
        >
          <motion.div
            initial={{ scale: 0.94, y: 10 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.96, y: 6 }}
            transition={{ type: "spring", stiffness: 340, damping: 26 }}
            className="flex w-full max-w-md flex-col items-center gap-5 rounded-3xl border-2 border-dashed border-primary bg-surface px-8 py-10 text-center shadow-pop"
          >
            <PagesIllustration active />
            <div>
              <div className="text-lg font-semibold">{replacing ? "Drop to replace the PDF" : "Drop to upload"}</div>
              <div className="mt-1 text-sm text-fg-3">
                {replacing ? <>“{replacing}” is replaced once the new one has uploaded.</> : "PDF files up to 50 MB"}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return ""
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s left`
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s left`
}

/** Progress, success and failure of the current upload. Renders nothing while idle. */
export function PdfUploadStatus({ state, onRetry, className }: { state: PdfUploadState; onRetry: () => void; className?: string }) {
  useEffect(() => {
    if (state.status !== "done") return
    const t = setTimeout(dismissPdfUpload, 3000)
    return () => clearTimeout(t)
  }, [state])

  if (state.status === "idle") return null

  let body: React.ReactNode
  if (state.status === "uploading" || state.status === "finishing") {
    const finishing = state.status === "finishing"
    const sent = finishing ? state.size : state.sent
    const percent = Math.min(100, Math.floor((sent / state.size) * 100))
    // Speed and time left come from bytes the server confirmed, once there's a few seconds of data.
    const elapsed = state.status === "uploading" ? (Date.now() - state.startedAt) / 1000 : 0
    const saved = state.status === "uploading" ? state.saved : state.size
    const speed = elapsed > 2 && saved > 0 ? saved / elapsed : 0
    const detail = finishing
      ? "Saving to your database…"
      : [`${formatBytes(sent)} of ${formatBytes(state.size)}`, speed > 0 && `${formatBytes(speed)}/s`, speed > 0 && formatDuration((state.size - saved) / speed)]
          .filter(Boolean)
          .join(" · ")
    body = (
      <>
        <div className="flex items-center gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-ink">
            {finishing ? <Spinner /> : <Upload className="size-[18px]" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-3">
              <span className="truncate text-sm font-medium">{state.name}</span>
              <span className="shrink-0 text-sm font-semibold tabular-nums">{percent}%</span>
            </div>
            <div className="mt-0.5 truncate text-xs text-fg-3" aria-live="polite">
              {detail}
            </div>
          </div>
          {!finishing && (
            <Button variant="ghost" size="sm" onClick={cancelPdfUpload}>
              Cancel
            </Button>
          )}
        </div>
        <div
          className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--meter-track)]"
          role="progressbar"
          aria-label={`Uploading ${state.name}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <motion.div
            className="upload-stripes h-full rounded-full"
            initial={false}
            animate={{ width: `${Math.max(3, percent)}%` }}
            transition={{ type: "spring", stiffness: 120, damping: 24 }}
          />
        </div>
      </>
    )
  } else if (state.status === "done") {
    body = (
      <div className="flex items-center gap-3">
        <motion.div
          initial={{ scale: 0.4, rotate: -20 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ type: "spring", stiffness: 420, damping: 16 }}
          className="grid size-10 shrink-0 place-items-center rounded-xl bg-[color-mix(in_oklab,var(--success)_14%,transparent)] text-success-ink"
        >
          <CircleCheck className="size-5" />
        </motion.div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{state.pdf.name}</div>
          <div className="text-xs text-fg-3">Uploaded · {formatBytes(state.pdf.size)}</div>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={dismissPdfUpload} aria-label="Dismiss">
          <X />
        </Button>
      </div>
    )
  } else {
    body = (
      <div className="flex items-start gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-[color-mix(in_oklab,var(--danger)_12%,transparent)] text-danger-ink">
          <FileText className="size-[18px]" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">Couldn&apos;t upload {state.name}</div>
          <div className="mt-0.5 text-[13px] text-danger-ink" role="alert">
            {state.message}
          </div>
        </div>
        <div className="flex shrink-0 gap-1">
          <Button variant="secondary" size="sm" onClick={onRetry}>
            <RefreshCw /> Choose a file
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={dismissPdfUpload} aria-label="Dismiss">
            <X />
          </Button>
        </div>
      </div>
    )
  }

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn("rounded-2xl border border-border bg-surface p-4 shadow-card", className)}
    >
      {body}
    </motion.div>
  )
}
