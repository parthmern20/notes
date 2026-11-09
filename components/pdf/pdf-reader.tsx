"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import { mutate } from "swr"
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleCheck,
  CloudDownload,
  Download,
  Ellipsis,
  FileExclamationPoint,
  FileText,
  ListTree,
  Lock,
  Maximize2,
  Minimize2,
  Moon,
  RefreshCw,
  Search,
  Trash,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react"
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist"
import type { DocumentInitParameters } from "pdfjs-dist/types/src/display/api"
import type { EventBus, PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs"
import { api, errorMessage, PDF_KEY } from "@/lib/client/api"
import { isTypingTarget, useStoredState } from "@/lib/client/hooks"
import { cachePdf, downloadPdf, pdfFileUrl, PdfByteLoader, PdfGoneError, readCachedPdf } from "@/lib/client/pdf"
import { loadPdfJs, PDFJS_ASSETS, PDFJS_IMAGES } from "@/lib/client/pdfjs"
import { formatBytes, PDF_BLOCK_BYTES } from "@/lib/pdf"
import type { PdfDTO } from "@/lib/types"
import { cn, plural } from "@/lib/utils"
import { Button, Spinner } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
} from "@/components/ui/overlays"
import { Input } from "@/components/ui/primitives"

// ───────────── Types & constants ─────────────

interface Reader {
  viewer: PDFViewer
  eventBus: EventBus
  linkService: PDFLinkService
  doc: PDFDocumentProxy
}

interface OutlineNode {
  id: string
  title: string
  dest: string | unknown[] | null
  url: string | null
  items: OutlineNode[]
}

type Offline = { kind: "checking" } | { kind: "saving"; progress: number } | { kind: "saved" } | { kind: "off"; reason: string }

/** pdf.js `FindState`. */
const FIND = { FOUND: 0, NOT_FOUND: 1, WRAPPED: 2, PENDING: 3 } as const

const ZOOM_PRESETS = [
  { value: "auto", label: "Automatic" },
  { value: "page-width", label: "Fit width" },
  { value: "page-fit", label: "Fit page" },
] as const
const ZOOM_LEVELS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
const PRESET_VALUES = new Set<string>(ZOOM_PRESETS.map((p) => p.value))

/** Maps a client point to the zoom origin PDF.js expects (relative to the container's offset parent). */
function zoomOrigin(container: HTMLElement, x: number, y: number): [number, number] {
  const rect = container.getBoundingClientRect()
  return [x - rect.left + container.offsetLeft, y - rect.top + container.offsetTop]
}

async function readOutline(doc: PDFDocumentProxy): Promise<OutlineNode[]> {
  const raw = (await doc.getOutline()) ?? []
  let n = 0
  type Raw = { title: string; dest: string | unknown[] | null; url: string | null; items?: Raw[] }
  const map = (items: Raw[]): OutlineNode[] =>
    items.map((i) => ({ id: String(n++), title: i.title || "Untitled", dest: i.dest, url: i.url, items: map(i.items ?? []) }))
  return map(raw as Raw[])
}

/** Page number (1-based) an outline destination points to, if it can be resolved. */
async function destinationPage(doc: PDFDocumentProxy, dest: OutlineNode["dest"]): Promise<number | null> {
  try {
    const explicit = typeof dest === "string" ? await doc.getDestination(dest) : dest
    const ref = Array.isArray(explicit) ? explicit[0] : null
    if (Number.isInteger(ref)) return (ref as number) + 1
    if (ref && typeof ref === "object") return (await doc.getPageIndex(ref as Parameters<PDFDocumentProxy["getPageIndex"]>[0])) + 1
  } catch {
    // Broken destinations are common in real-world PDFs; the item just won't show a page number.
  }
  return null
}

function flatten(nodes: OutlineNode[], out: OutlineNode[] = []): OutlineNode[] {
  for (const node of nodes) {
    out.push(node)
    flatten(node.items, out)
  }
  return out
}

function loadErrorMessage(err: unknown): string {
  const name = (err as { name?: string } | null)?.name
  if (name === "InvalidPDFException") return "This file is damaged or isn't a valid PDF."
  if (name === "PasswordException") return "This PDF is password-protected."
  if (err instanceof PdfGoneError) return err.message
  return "Couldn't open the PDF. Check your connection and try again."
}

// ───────────── Small pieces ─────────────

function ToolButton({
  label,
  shortcut,
  onClick,
  active,
  disabled,
  className,
  children,
}: {
  label: string
  shortcut?: string
  onClick: () => void
  active?: boolean
  disabled?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <Tooltip content={label} shortcut={shortcut} side="bottom">
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        onClick={onClick}
        disabled={disabled}
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-lg text-fg-2 outline-none transition-[background-color,color,transform] hover:bg-surface-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-[var(--ring)] active:scale-95 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-[17px]",
          active && "bg-primary-soft text-primary-ink hover:bg-primary-soft hover:text-primary-ink",
          className,
        )}
      >
        {children}
      </button>
    </Tooltip>
  )
}

function PageInput({ page, pages, onGo }: { page: number; pages: number; onGo: (page: number) => void }) {
  const [draft, setDraft] = useState(String(page))
  useEffect(() => setDraft(String(page)), [page])
  const digits = Math.max(2, String(pages).length)
  return (
    <form
      className="flex items-center gap-1.5 text-[13px] tabular-nums"
      onSubmit={(e) => {
        e.preventDefault()
        const n = Number.parseInt(draft, 10)
        if (n >= 1 && n <= pages) onGo(n)
        else setDraft(String(page))
        ;(e.currentTarget.elements[0] as HTMLInputElement | undefined)?.blur()
      }}
    >
      <input
        aria-label="Page number"
        inputMode="numeric"
        value={draft}
        onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
        onFocus={(e) => e.target.select()}
        onBlur={() => setDraft(String(page))}
        style={{ width: `${digits + 2.2}ch` }}
        className="h-8 rounded-lg border border-border bg-surface text-center font-medium text-fg shadow-soft outline-none transition-[border-color,box-shadow] hover:border-border-strong focus:border-primary focus:ring-4 focus:ring-[var(--primary-soft)]"
      />
      <span className="whitespace-nowrap text-fg-3">/ {pages || "–"}</span>
    </form>
  )
}

function OfflineBadge({ state }: { state: Offline }) {
  if (state.kind === "checking") return null
  const { icon, label, tone } =
    state.kind === "saved"
      ? { icon: <CircleCheck />, label: "Saved on this device — opens instantly next time", tone: "text-success-ink" }
      : state.kind === "saving"
        ? {
            icon: <ProgressRing value={state.progress} />,
            label: `Saving a copy on this device… ${Math.floor(state.progress * 100)}%`,
            tone: "text-primary-ink",
          }
        : { icon: <CloudDownload />, label: state.reason, tone: "text-fg-3" }
  return (
    <Tooltip content={label} side="bottom">
      <span
        role="status"
        aria-label={label}
        className={cn("grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-[17px]", tone)}
      >
        {icon}
      </span>
    </Tooltip>
  )
}

function ProgressRing({ value }: { value: number }) {
  const r = 7
  const c = 2 * Math.PI * r
  return (
    <svg viewBox="0 0 18 18" aria-hidden className="-rotate-90">
      <circle cx="9" cy="9" r={r} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.2" />
      <circle
        cx="9"
        cy="9"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.max(0.04, value))}
        className="transition-[stroke-dashoffset] duration-300"
      />
    </svg>
  )
}

function SearchBar({
  inputRef,
  query,
  onQuery,
  matches,
  state,
  onNext,
  onPrevious,
  onClose,
}: {
  inputRef: RefObject<HTMLInputElement | null>
  query: string
  onQuery: (query: string) => void
  matches: { current: number; total: number } | null
  state: number | null
  onNext: () => void
  onPrevious: () => void
  onClose: () => void
}) {
  const status =
    !query.trim()
      ? ""
      : state === FIND.PENDING && !matches?.total
        ? "Searching…"
        : matches?.total
          ? `${matches.current} of ${matches.total}`
          : state === FIND.NOT_FOUND
            ? "No matches"
            : ""
  return (
    <motion.div
      initial={{ opacity: 0, y: -8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -6, scale: 0.98 }}
      transition={{ type: "spring", stiffness: 420, damping: 32 }}
      role="search"
      className="absolute inset-x-3 top-3 z-20 flex items-center gap-1 rounded-xl border border-border bg-surface/95 p-1 shadow-pop backdrop-blur sm:left-auto sm:w-[360px]"
    >
      <Search className="ml-2 size-4 shrink-0 text-fg-3" />
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            if (e.shiftKey) onPrevious()
            else onNext()
          } else if (e.key === "Escape") {
            e.preventDefault()
            onClose()
          }
        }}
        placeholder="Find in PDF"
        aria-label="Find in PDF"
        className="h-8 min-w-0 flex-1 bg-transparent px-1.5 text-sm text-fg outline-none placeholder:text-fg-3"
      />
      <span
        aria-live="polite"
        className={cn("shrink-0 px-1 text-xs tabular-nums", state === FIND.NOT_FOUND && query.trim() ? "text-danger-ink" : "text-fg-3")}
      >
        {status}
      </span>
      <ToolButton label="Previous match" shortcut="Shift ↵" onClick={onPrevious} disabled={!matches?.total}>
        <ChevronUp />
      </ToolButton>
      <ToolButton label="Next match" shortcut="↵" onClick={onNext} disabled={!matches?.total}>
        <ChevronDown />
      </ToolButton>
      <ToolButton label="Close search" shortcut="Esc" onClick={onClose}>
        <X />
      </ToolButton>
    </motion.div>
  )
}

function OutlineTree({
  nodes,
  depth,
  pageOf,
  activeId,
  expanded,
  onToggle,
  onNavigate,
}: {
  nodes: OutlineNode[]
  depth: number
  pageOf: Map<string, number>
  activeId: string | null
  expanded: Set<string>
  onToggle: (id: string) => void
  onNavigate: (node: OutlineNode) => void
}) {
  return (
    <ul className={cn("grid gap-px", depth > 0 && "ml-3 border-l border-border pl-1.5")}>
      {nodes.map((node) => {
        const open = expanded.has(node.id)
        const page = pageOf.get(node.id)
        const active = node.id === activeId
        return (
          <li key={node.id}>
            <div
              className={cn(
                "group flex items-center gap-0.5 rounded-lg pr-1.5 text-[13px] transition-colors",
                active ? "bg-primary-soft text-primary-ink" : "text-fg-2 hover:bg-surface-2 hover:text-fg",
              )}
            >
              {node.items.length > 0 ? (
                <button
                  type="button"
                  onClick={() => onToggle(node.id)}
                  aria-label={open ? `Collapse ${node.title}` : `Expand ${node.title}`}
                  aria-expanded={open}
                  className="grid size-6 shrink-0 place-items-center rounded-md text-fg-3 hover:text-fg"
                >
                  <ChevronRight className={cn("size-3.5 transition-transform duration-200", open && "rotate-90")} />
                </button>
              ) : (
                <span className="w-6 shrink-0" />
              )}
              <button
                type="button"
                onClick={() => onNavigate(node)}
                aria-current={active ? "location" : undefined}
                className="flex min-w-0 flex-1 items-baseline gap-2 py-1.5 text-left"
              >
                <span className={cn("min-w-0 flex-1 line-clamp-2", depth === 0 && "font-medium")}>{node.title}</span>
                {page && <span className="shrink-0 text-[11px] tabular-nums text-fg-3">{page}</span>}
              </button>
            </div>
            {open && node.items.length > 0 && (
              <OutlineTree
                nodes={node.items}
                depth={depth + 1}
                pageOf={pageOf}
                activeId={activeId}
                expanded={expanded}
                onToggle={onToggle}
                onNavigate={onNavigate}
              />
            )}
          </li>
        )
      })}
    </ul>
  )
}

function PasswordDialog({
  retry,
  onSubmit,
  onCancel,
}: {
  retry: boolean
  onSubmit: (password: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState("")
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent size="sm">
        <DialogHeader
          icon={<Lock />}
          title="This PDF is password-protected"
          description={retry ? "That password didn't work. Try again." : "Enter the password to open it. It's only used on this device."}
        />
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (value) onSubmit(value)
          }}
        >
          <Input type="password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} aria-label="PDF password" placeholder="Password" />
          <DialogFooter>
            <Button variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={!value}>
              Open PDF
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ───────────── The reader ─────────────

export function PdfReader({
  pdf,
  onReplace,
  onRemove,
  onGone,
}: {
  pdf: PdfDTO
  onReplace: () => void
  onRemove: () => void
  /** Called when the PDF turns out to have been replaced or removed (e.g. from another tab). */
  onGone: () => void
}) {
  const bodyRef = useRef<HTMLDivElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const readerRef = useRef<Reader | null>(null)
  const loaderRef = useRef<PdfByteLoader | null>(null)
  const retriesRef = useRef<(() => void)[]>([])
  const pdfRef = useRef(pdf)
  pdfRef.current = pdf
  const onGoneRef = useRef(onGone)
  onGoneRef.current = onGone

  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading")
  const [loadError, setLoadError] = useState<string | null>(null)
  const [rangeError, setRangeError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [page, setPage] = useState(Math.max(1, pdf.lastPage))
  const [pages, setPages] = useState(pdf.pages ?? 0)
  const [scale, setScale] = useState<number | null>(null)
  const [zoom, setZoom] = useStoredState("mnemo:pdf-zoom", "auto")
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const [darkPages, setDarkPages] = useStoredState("mnemo:pdf-dark-pages", false)
  const [narrow, setNarrow] = useState(false)
  // Docked outline on wide screens (remembered); on narrow ones it overlays the pages, so it starts closed.
  const [outlineDocked, setOutlineDocked] = useStoredState("mnemo:pdf-outline-open", true)
  const [outlineOverlay, setOutlineOverlay] = useState(false)
  const outlineOpen = narrow ? outlineOverlay : outlineDocked
  const setOutlineOpen = narrow ? setOutlineOverlay : setOutlineDocked
  const [outline, setOutline] = useState<OutlineNode[]>([])
  const [outlinePages, setOutlinePages] = useState<Map<string, number>>(new Map())
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [focusMode, setFocusMode] = useState(false)
  const [offline, setOffline] = useState<Offline>({ kind: "checking" })
  const [password, setPassword] = useState<{ retry: boolean; submit: (password: string) => void; cancel: () => void } | null>(null)
  const [search, setSearch] = useState<{ open: boolean; query: string }>({ open: false, query: "" })
  const [matches, setMatches] = useState<{ current: number; total: number } | null>(null)
  const [findState, setFindState] = useState<number | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [pageFlash, setPageFlash] = useState(0)

  // ── Reading progress, saved to the server (debounced; flushed when leaving) ──
  const pendingRef = useRef<{ page?: number; pages?: number } | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const flushProgress = useCallback((keepalive = false) => {
    clearTimeout(saveTimer.current)
    const pending = pendingRef.current
    if (!pending) return
    pendingRef.current = null
    const id = pdfRef.current.id
    api.savePdfProgress({ id, ...pending }, { keepalive }).then(
      (saved) => mutate(PDF_KEY, (current?: PdfDTO | null) => (current?.id === saved.id ? saved : current), { revalidate: false }),
      () => {}, // best effort — the next page turn tries again
    )
  }, [])
  const saveProgress = useCallback(
    (patch: { page?: number; pages?: number }) => {
      pendingRef.current = { ...pendingRef.current, ...patch }
      clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => flushProgress(), 1500)
    },
    [flushProgress],
  )
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && flushProgress(true)
    const onPageHide = () => flushProgress(true)
    document.addEventListener("visibilitychange", onHide)
    window.addEventListener("pagehide", onPageHide)
    return () => {
      document.removeEventListener("visibilitychange", onHide)
      window.removeEventListener("pagehide", onPageHide)
      flushProgress(true)
    }
  }, [flushProgress])

  // ── Load the document ──
  useEffect(() => {
    const container = containerRef.current
    const viewerEl = viewerRef.current
    if (!container || !viewerEl) return
    let disposed = false
    const abort = new AbortController()
    let task: PDFDocumentLoadingTask | null = null
    let viewer: PDFViewer | null = null
    let loader: PdfByteLoader | null = null
    const { id, size } = pdfRef.current

    setStatus("loading")
    setLoadError(null)
    setRangeError(null)
    setOutline([])
    setOutlinePages(new Map())
    setMatches(null)
    setOffline({ kind: "checking" })
    retriesRef.current = []

    const run = async () => {
      const { pdfjs, viewer: V } = await loadPdfJs()
      if (disposed) return

      const eventBus = new V.EventBus()
      const linkService = new V.PDFLinkService({ eventBus, externalLinkTarget: V.LinkTarget.BLANK })
      const findController = new V.PDFFindController({ eventBus, linkService })
      viewer = new V.PDFViewer({
        container,
        viewer: viewerEl,
        eventBus,
        linkService,
        findController,
        textLayerMode: 1,
        annotationMode: pdfjs.AnnotationMode.ENABLE,
        imageResourcesPath: PDFJS_IMAGES,
        enableAutoLinking: true,
      })
      linkService.setViewer(viewer)
      const v = viewer

      eventBus.on("pagesinit", () => {
        v.currentScaleValue = zoomRef.current
        const start = Math.min(Math.max(1, pdfRef.current.lastPage), v.pagesCount)
        if (start > 1) v.currentPageNumber = start
        else container.scrollTop = 0 // applying the zoom scrolls to the page edge; show the gap above page 1
      })
      eventBus.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => {
        setPage(pageNumber)
        setPageFlash(Date.now())
        saveProgress({ page: pageNumber })
      })
      eventBus.on("scalechanging", ({ scale, presetValue }: { scale: number; presetValue?: string }) => {
        setScale(scale)
        setZoom(presetValue ?? String(scale))
      })
      eventBus.on("updatefindmatchescount", ({ matchesCount }: { matchesCount: { current: number; total: number } }) =>
        setMatches(matchesCount),
      )
      eventBus.on(
        "updatefindcontrolstate",
        ({ state, matchesCount }: { state: number; matchesCount?: { current: number; total: number } }) => {
          setFindState(state)
          if (matchesCount) setMatches(matchesCount)
        },
      )

      // Two-finger pinch on touch screens. PDF.js rounds scales to 2 decimals, so small steps accumulate.
      let unused = 1
      new pdfjs.TouchManager({
        container,
        onPinchStart: () => {
          unused = 1
        },
        onPinching: ([x, y]: [number, number], previous: number, distance: number, dx: number, dy: number) => {
          unused *= distance / previous
          if (Math.round(v.currentScale * unused * 100) === Math.round(v.currentScale * 100)) return
          v.updateScale({ drawingDelay: 300, scaleFactor: unused, origin: zoomOrigin(container, x, y), pan: [dx, dy] })
          unused = 1
        },
        signal: abort.signal,
      })

      // Open from the copy on this device when there is one; otherwise load only the parts in view.
      const cached = await readCachedPdf(id)
      if (disposed) return
      let source: DocumentInitParameters
      if (cached) {
        source = { data: new Uint8Array(await cached.arrayBuffer()) }
        setOffline({ kind: "saved" })
      } else {
        const l = (loader = new PdfByteLoader(pdfFileUrl(id), size))
        loaderRef.current = l
        const head = Math.min(PDF_BLOCK_BYTES, size)
        // The header is at the start and the cross-reference table at the end: fetch both at once.
        await Promise.all([l.ensure(0, head), l.ensure(size - head, size)])
        if (disposed) return
        const transport = new pdfjs.PDFDataRangeTransport(size, l.data.slice(0, head), true)
        transport.requestDataRange = (begin: number, end: number) => {
          const request = () =>
            l.ensure(begin, end).then(
              () => !disposed && transport.onDataRange(begin, l.data.slice(begin, end)),
              (err: unknown) => {
                if (disposed) return
                if (err instanceof PdfGoneError) return onGoneRef.current()
                retriesRef.current.push(request)
                setRangeError("Part of the PDF didn't load.")
              },
            )
          void request()
        }
        source = { range: transport, rangeChunkSize: PDF_BLOCK_BYTES, disableAutoFetch: true, disableStream: true }
        setOffline({ kind: "saving", progress: l.loaded / size })
      }

      task = pdfjs.getDocument({ ...source, ...PDFJS_ASSETS })
      const loadingTask = task
      task.onPassword = (update: (password: string) => void, reason: number) => {
        setPassword({
          retry: reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD,
          submit: (value) => {
            setPassword(null)
            update(value)
          },
          cancel: () => {
            setPassword(null)
            void loadingTask.destroy()
            setLoadError("This PDF is password-protected.")
            setStatus("error")
          },
        })
      }
      const doc = await task.promise
      if (disposed) return
      v.setDocument(doc)
      linkService.setDocument(doc)
      readerRef.current = { viewer: v, eventBus, linkService, doc }
      setPages(doc.numPages)
      setStatus("ready")
      container.focus({ preventScroll: true })
      if (pdfRef.current.pages !== doc.numPages) saveProgress({ pages: doc.numPages })

      void readOutline(doc).then(async (nodes) => {
        if (disposed || !nodes.length) return
        setOutline(nodes)
        const flat = flatten(nodes)
        setExpanded(new Set(flat.length <= 60 ? nodes.map((n) => n.id) : []))
        const resolved = new Map<string, number>()
        for (const node of flat.slice(0, 500)) {
          const p = await destinationPage(doc, node.dest)
          if (p) resolved.set(node.id, p)
        }
        if (!disposed) setOutlinePages(resolved)
      })

      // Once the first page is on screen, quietly save a full copy on this device.
      if (loader) {
        const l = loader
        void (async () => {
          await v.onePageRendered
          if (disposed) return
          const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
          if (saveData) return setOffline({ kind: "off", reason: "Data saver is on, so only the pages you read are loaded" })
          l.onProgress = (loaded) => setOffline({ kind: "saving", progress: loaded / size })
          const data = await l.loadAll()
          if (disposed) return
          const saved = await cachePdf(id, new Blob([data], { type: "application/pdf" }))
          setOffline(saved ? { kind: "saved" } : { kind: "off", reason: "This browser isn't letting the app store the PDF (private window or storage full)" })
        })().catch(() => {
          if (!disposed) setOffline({ kind: "off", reason: "Couldn't save a copy on this device — pages load as you read" })
        })
      }
    }

    run().catch((err) => {
      if (disposed) return
      if (err instanceof PdfGoneError) return onGoneRef.current()
      console.error("[pdf]", err)
      setLoadError(loadErrorMessage(err))
      setStatus("error")
    })

    return () => {
      disposed = true
      abort.abort()
      loader?.destroy()
      loaderRef.current = null
      readerRef.current = null
      void task?.destroy()
      viewer?.setDocument(null)
    }
    // `attempt` re-runs the load after an error.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf.id, pdf.size, attempt])

  // ── Narrow layout: measured on the whole reader body, which the outline doesn't change ──
  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < 760))
    observer.observe(body)
    return () => observer.disconnect()
  }, [])

  // ── Keep "fit" zoom levels fitted when the pages area resizes (window, sidebar, outline, focus
  // mode). Waits for the resize to settle so pages aren't re-rendered on every animation frame. ──
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const observer = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const v = readerRef.current?.viewer
        if (!v) return
        if (PRESET_VALUES.has(v.currentScaleValue)) v.currentScaleValue = v.currentScaleValue
        v.update()
      }, 150)
    })
    observer.observe(container)
    return () => {
      observer.disconnect()
      clearTimeout(timer)
    }
  }, [attempt])

  // ── Ctrl/⌘ + wheel (and trackpad pinch) zooms the PDF, not the page ──
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let unused = 1
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return
      const v = readerRef.current?.viewer
      if (!v) return
      e.preventDefault()
      const origin = zoomOrigin(container, e.clientX, e.clientY)
      if (e.deltaMode === WheelEvent.DOM_DELTA_PIXEL && Math.abs(e.deltaY) < 40) {
        unused *= Math.exp(-e.deltaY / 100)
        if (Math.round(v.currentScale * unused * 100) === Math.round(v.currentScale * 100)) return
        v.updateScale({ drawingDelay: 300, scaleFactor: unused, origin })
        unused = 1
      } else {
        v.updateScale({ drawingDelay: 300, steps: e.deltaY < 0 ? 1 : -1, origin })
      }
    }
    container.addEventListener("wheel", onWheel, { passive: false })
    return () => container.removeEventListener("wheel", onWheel)
  }, [attempt])

  // ── Search ──
  const dispatchFind = useCallback((query: string, again = false, previous = false) => {
    readerRef.current?.eventBus.dispatch("find", {
      source: null,
      type: again ? "again" : "",
      query,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: previous,
      matchDiacritics: false,
    })
  }, [])
  const openSearch = useCallback(() => {
    setSearch((s) => ({ ...s, open: true }))
    requestAnimationFrame(() => {
      searchRef.current?.focus()
      searchRef.current?.select()
    })
  }, [])
  const closeSearch = useCallback(() => {
    setSearch((s) => ({ ...s, open: false }))
    setMatches(null)
    readerRef.current?.eventBus.dispatch("findbarclose", { source: null })
    containerRef.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    if (!search.open) return
    const query = search.query.trim()
    if (!query) {
      setMatches(null)
      readerRef.current?.eventBus.dispatch("findbarclose", { source: null })
      return
    }
    const t = setTimeout(() => dispatchFind(query), 180)
    return () => clearTimeout(t)
  }, [search.open, search.query, dispatchFind])

  // ── Navigation & zoom ──
  const goToPage = useCallback((n: number) => {
    const v = readerRef.current?.viewer
    if (v) v.currentPageNumber = n
  }, [])
  const zoomBy = useCallback((steps: number) => readerRef.current?.viewer.updateScale({ steps, drawingDelay: 200 }), [])
  const setZoomValue = useCallback(
    (value: string) => {
      const v = readerRef.current?.viewer
      if (v) v.currentScaleValue = value
      else setZoom(value)
    },
    [setZoom],
  )

  const exitFocus = useCallback(() => {
    setFocusMode(false)
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
  }, [])
  const toggleFocus = useCallback(() => {
    if (focusMode) return exitFocus()
    setFocusMode(true)
    // Real full screen where the browser allows it; the overlay alone works everywhere else.
    void document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {})
  }, [focusMode, exitFocus])
  useEffect(() => {
    const onChange = () => !document.fullscreenElement && setFocusMode(false)
    document.addEventListener("fullscreenchange", onChange)
    return () => document.removeEventListener("fullscreenchange", onChange)
  }, [])

  // ── Keyboard ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || status !== "ready") return
      const target = e.target as HTMLElement | null
      if (target?.closest?.('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return
      const mod = e.metaKey || e.ctrlKey
      if (mod && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault()
        openSearch()
        return
      }
      if (mod || e.altKey || isTypingTarget(target)) return
      const v = readerRef.current?.viewer
      if (!v) return
      const container = containerRef.current
      const pansSideways = !!container && container.scrollWidth > container.clientWidth + 1
      switch (e.key) {
        case "ArrowLeft":
          if (pansSideways) return
          e.preventDefault()
          v.previousPage()
          break
        case "ArrowRight":
          if (pansSideways) return
          e.preventDefault()
          v.nextPage()
          break
        case "+":
        case "=":
          e.preventDefault()
          zoomBy(1)
          break
        case "-":
        case "_":
          e.preventDefault()
          zoomBy(-1)
          break
        case "0":
          e.preventDefault()
          setZoomValue("auto")
          break
        case "f":
        case "F":
          e.preventDefault()
          toggleFocus()
          break
        case "Escape":
          if (search.open) closeSearch()
          else if (focusMode) exitFocus()
          break
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [status, search.open, focusMode, openSearch, closeSearch, zoomBy, setZoomValue, toggleFocus, exitFocus])

  // ── Outline ──
  const flatOutline = useMemo(() => flatten(outline), [outline])
  const activeOutlineId = useMemo(() => {
    let best: { id: string; page: number } | null = null
    for (const node of flatOutline) {
      const p = outlinePages.get(node.id)
      if (p && p <= page && (!best || p >= best.page)) best = { id: node.id, page: p }
    }
    return best?.id ?? null
  }, [flatOutline, outlinePages, page])
  const navigateOutline = useCallback(
    (node: OutlineNode) => {
      const reader = readerRef.current
      if (!reader) return
      if (node.dest) void reader.linkService.goToDestination(node.dest)
      else if (node.url) window.open(node.url, "_blank", "noopener,noreferrer")
      if (narrow) setOutlineOpen(false)
    },
    [narrow, setOutlineOpen],
  )
  const toggleNode = useCallback(
    (id: string) =>
      setExpanded((prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      }),
    [],
  )

  const onDownload = async () => {
    setDownloading(true)
    try {
      await downloadPdf(pdf, loaderRef.current)
    } catch (err) {
      toast.error("Couldn't download the PDF", { description: errorMessage(err) })
    } finally {
      setDownloading(false)
    }
  }

  const retryRanges = () => {
    const pending = retriesRef.current
    retriesRef.current = []
    setRangeError(null)
    for (const request of pending) request()
  }

  const ready = status === "ready"
  const showOutline = outlineOpen && outline.length > 0 && ready
  const zoomLabel = scale ? `${Math.round(scale * 100)}%` : "–"
  const progress = pages ? page / pages : 0

  return (
    <div
      className={cn(
        "flex min-h-0 flex-col overflow-hidden border border-border bg-surface shadow-card",
        focusMode ? "fixed inset-0 z-[45] rounded-none border-0" : "h-full rounded-2xl",
      )}
    >
      {/* Toolbar */}
      <div className="relative z-10 flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-border bg-surface/95 px-2.5 py-2 backdrop-blur sm:px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {outline.length > 0 && (
            <ToolButton label={outlineOpen ? "Hide outline" : "Show outline"} onClick={() => setOutlineOpen((o) => !o)} active={showOutline}>
              <ListTree />
            </ToolButton>
          )}
          <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-[color-mix(in_oklab,#e5484d_12%,transparent)] text-[#d93036] dark:text-[#ff8589] [&_svg]:size-[17px]">
            <FileText />
          </div>
          <div className="min-w-0">
            <div className="truncate text-[13.5px] font-semibold leading-tight" title={pdf.name}>
              {pdf.name}
            </div>
            <div className="truncate text-[11.5px] text-fg-3">
              {formatBytes(pdf.size)}
              {pages > 0 && ` · ${plural(pages, "page")}`}
            </div>
          </div>
        </div>

        <div className="flex w-full items-center justify-between gap-1 sm:w-auto sm:justify-end">
          <div className="flex items-center gap-1">
            <ToolButton label="Previous page" shortcut="←" onClick={() => readerRef.current?.viewer.previousPage()} disabled={!ready || page <= 1}>
              <ChevronLeft />
            </ToolButton>
            <PageInput page={page} pages={pages} onGo={goToPage} />
            <ToolButton label="Next page" shortcut="→" onClick={() => readerRef.current?.viewer.nextPage()} disabled={!ready || page >= pages}>
              <ChevronRight />
            </ToolButton>
          </div>

          <span className="mx-1 hidden h-5 w-px bg-border sm:block" />

          <div className="flex items-center gap-0.5">
            {/* On phones, pinch to zoom; the percentage menu keeps the presets. */}
            <ToolButton label="Zoom out" shortcut="−" onClick={() => zoomBy(-1)} disabled={!ready} className="max-sm:hidden">
              <ZoomOut />
            </ToolButton>
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={!ready}
                className="h-8 min-w-[58px] rounded-lg px-1.5 text-[13px] font-medium tabular-nums text-fg-2 outline-none transition-colors hover:bg-surface-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-[var(--ring)] disabled:opacity-40"
                aria-label={`Zoom: ${zoomLabel}`}
              >
                {zoomLabel}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" className="min-w-40">
                {ZOOM_PRESETS.map((p) => (
                  <DropdownMenuItem key={p.value} onSelect={() => setZoomValue(p.value)} icon={zoom === p.value ? <Check /> : <span className="size-4" />}>
                    {p.label}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                {ZOOM_LEVELS.map((level) => (
                  <DropdownMenuItem
                    key={level}
                    onSelect={() => setZoomValue(String(level))}
                    icon={!PRESET_VALUES.has(zoom) && Number(zoom) === level ? <Check /> : <span className="size-4" />}
                  >
                    {Math.round(level * 100)}%
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <ToolButton label="Zoom in" shortcut="+" onClick={() => zoomBy(1)} disabled={!ready} className="max-sm:hidden">
              <ZoomIn />
            </ToolButton>
          </div>

          <span className="mx-1 hidden h-5 w-px bg-border sm:block" />

          <div className="flex items-center gap-0.5">
            <ToolButton label="Find in PDF" shortcut="Ctrl F" onClick={() => (search.open ? closeSearch() : openSearch())} active={search.open} disabled={!ready}>
              <Search />
            </ToolButton>
            <ToolButton
              label={darkPages ? "Show pages as printed" : "Dark pages (easier at night)"}
              onClick={() => setDarkPages((d) => !d)}
              active={darkPages}
              className="max-sm:hidden"
            >
              <Moon />
            </ToolButton>
            <ToolButton label={focusMode ? "Exit focus mode" : "Focus mode"} shortcut="F" onClick={toggleFocus} active={focusMode} className="max-sm:hidden">
              {focusMode ? <Minimize2 /> : <Maximize2 />}
            </ToolButton>
            <OfflineBadge state={offline} />
            <ToolButton label="Download PDF" onClick={onDownload} disabled={downloading} className="max-sm:hidden">
              {downloading ? <Spinner className="size-[17px]" /> : <Download />}
            </ToolButton>
            <DropdownMenu>
              <Tooltip content="More" side="bottom">
                <DropdownMenuTrigger
                  aria-label="More actions"
                  className="grid size-8 shrink-0 place-items-center rounded-lg text-fg-2 outline-none transition-colors hover:bg-surface-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-[var(--ring)] [&_svg]:size-[17px]"
                >
                  <Ellipsis />
                </DropdownMenuTrigger>
              </Tooltip>
              <DropdownMenuContent>
                <DropdownMenuLabel>PDF</DropdownMenuLabel>
                <DropdownMenuItem icon={<Download />} onSelect={onDownload} disabled={downloading}>
                  Download
                </DropdownMenuItem>
                <DropdownMenuItem icon={<Upload />} onSelect={onReplace}>
                  Replace with another PDF
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem icon={<Moon />} onSelect={() => setDarkPages((d) => !d)} shortcut={darkPages ? "On" : "Off"}>
                  Dark pages
                </DropdownMenuItem>
                <DropdownMenuItem icon={focusMode ? <Minimize2 /> : <Maximize2 />} onSelect={toggleFocus} shortcut="F">
                  {focusMode ? "Exit focus mode" : "Focus mode"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem icon={<Trash />} tone="danger" onSelect={onRemove}>
                  Remove PDF
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>

      <div ref={bodyRef} className="relative flex min-h-0 flex-1">
        {/* Outline */}
        <AnimatePresence initial={false}>
          {showOutline && (
            <>
              {narrow && (
                <motion.button
                  type="button"
                  aria-label="Close outline"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setOutlineOpen(false)}
                  className="absolute inset-0 z-20 bg-[rgb(6_8_16/0.35)] backdrop-blur-[1px]"
                />
              )}
              <motion.aside
                key="outline"
                aria-label="Outline"
                initial={{ x: -24, opacity: 0, width: narrow ? 280 : 0 }}
                animate={{ x: 0, opacity: 1, width: 280 }}
                exit={{ x: -24, opacity: 0, width: narrow ? 280 : 0 }}
                transition={{ type: "spring", stiffness: 380, damping: 36 }}
                className={cn(
                  "z-30 flex shrink-0 flex-col overflow-hidden border-r border-border bg-surface",
                  narrow && "absolute inset-y-0 left-0 shadow-pop",
                )}
              >
                <div className="flex h-11 shrink-0 items-center justify-between px-3">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-fg-3">Outline</span>
                  <ToolButton label="Hide outline" onClick={() => setOutlineOpen(false)}>
                    <X />
                  </ToolButton>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-4">
                  <OutlineTree
                    nodes={outline}
                    depth={0}
                    pageOf={outlinePages}
                    activeId={activeOutlineId}
                    expanded={expanded}
                    onToggle={toggleNode}
                    onNavigate={navigateOutline}
                  />
                </div>
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        {/* Pages */}
        <div className={cn("pdf-stage relative min-w-0 flex-1", darkPages && "pdf-dark")}>
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[3px] bg-transparent">
            <motion.div
              className="h-full origin-left bg-[linear-gradient(90deg,var(--primary),var(--accent-2))]"
              initial={false}
              animate={{ scaleX: ready ? progress : 0 }}
              transition={{ type: "spring", stiffness: 200, damping: 30 }}
            />
          </div>

          {/* Re-created on retry, so a fresh viewer never shares elements with a failed one. */}
          <div key={attempt} ref={containerRef} tabIndex={0} aria-label={`${pdf.name}, page ${page} of ${pages || "?"}`} className="pdf-scroll">
            <div ref={viewerRef} className="pdfViewer" />
          </div>

          <AnimatePresence>
            {search.open && (
              <SearchBar
                inputRef={searchRef}
                query={search.query}
                onQuery={(query) => setSearch({ open: true, query })}
                matches={matches}
                state={findState}
                onNext={() => search.query.trim() && dispatchFind(search.query.trim(), true)}
                onPrevious={() => search.query.trim() && dispatchFind(search.query.trim(), true, true)}
                onClose={closeSearch}
              />
            )}
          </AnimatePresence>

          {/* Floating page indicator while scrolling */}
          {ready && pageFlash > 0 && <PageFlash stamp={pageFlash} page={page} pages={pages} />}

          {rangeError && (
            <div className="absolute inset-x-3 bottom-3 z-20 mx-auto flex max-w-md items-center gap-3 rounded-xl border border-border bg-surface px-3 py-2 text-sm shadow-pop">
              <FileExclamationPoint className="size-4 shrink-0 text-warning-ink" />
              <span className="flex-1 text-fg-2">{rangeError}</span>
              <Button size="sm" variant="secondary" onClick={retryRanges}>
                <RefreshCw /> Retry
              </Button>
            </div>
          )}

          <AnimatePresence>
            {status === "loading" && (
              <motion.div
                key="loading"
                initial={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.25 }}
                className="absolute inset-0 z-10 grid place-items-center"
              >
                <div className="flex flex-col items-center gap-4">
                  <div className="relative h-56 w-44 overflow-hidden rounded-md bg-surface shadow-card">
                    <div className="skeleton absolute inset-0 opacity-70" />
                    <div className="absolute inset-x-5 top-6 grid gap-2">
                      <div className="h-2.5 w-2/3 rounded-full bg-surface-3" />
                      <div className="h-2 rounded-full bg-surface-3" />
                      <div className="h-2 w-5/6 rounded-full bg-surface-3" />
                      <div className="h-2 w-4/6 rounded-full bg-surface-3" />
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-sm text-fg-3">
                    <Spinner /> Opening {pdf.name}…
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {status === "error" && (
            <div className="absolute inset-0 z-10 grid place-items-center p-6">
              <div className="flex max-w-sm flex-col items-center text-center">
                <div className="grid size-14 place-items-center rounded-2xl border border-border bg-surface text-danger-ink shadow-card [&_svg]:size-6">
                  <FileExclamationPoint />
                </div>
                <h3 className="mt-4 font-semibold">Couldn&apos;t open this PDF</h3>
                <p className="mt-1.5 text-sm text-fg-3">{loadError}</p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  <Button variant="primary" onClick={() => setAttempt((a) => a + 1)}>
                    <RefreshCw /> Try again
                  </Button>
                  <Button variant="secondary" onClick={onReplace}>
                    <Upload /> Upload another
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {password && <PasswordDialog retry={password.retry} onSubmit={password.submit} onCancel={password.cancel} />}
    </div>
  )
}

function PageFlash({ stamp, page, pages }: { stamp: number; page: number; pages: number }) {
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    setVisible(true)
    const t = setTimeout(() => setVisible(false), 1100)
    return () => clearTimeout(t)
  }, [stamp])
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 6 }}
          transition={{ duration: 0.18 }}
          className="pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-full bg-[rgb(14_18_32/0.82)] px-3 py-1 text-xs font-medium tabular-nums text-white shadow-pop backdrop-blur"
        >
          {page} / {pages}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
