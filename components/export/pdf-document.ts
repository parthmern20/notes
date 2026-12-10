// Turns notes into a pdfmake document: an optional cover and contents page, then each lesson in
// lesson order — takeaways, the note itself (code, commands, callouts, tables, images…), source and
// flashcards; index trackers become checklists with their progress. Clickable contents, PDF
// bookmarks, running headers and page numbers make long exports easy to find your way around.
import { format } from "date-fns"
import { ListChecks } from "lucide-react"
import type { CanvasElement, Content, CustomTableLayout, Margins, TDocumentDefinitions } from "pdfmake/interfaces"
import { CALLOUTS, calloutOf, languageMeta, type CalloutVariant } from "@/components/editor/blocks"
import { takeawayLines } from "@/components/reader/takeaways"
import { SKILL_ICONS } from "@/components/skills/skill-visuals"
import {
  classifyTerminalLines,
  createSlugger,
  docToText,
  extractHeadings,
  isDocEmpty,
  SHELLS,
  shellOf,
  terminalCommands,
  terminalLinesOf,
  type DocNode,
} from "@/lib/doc"
import { padLesson } from "@/lib/lessons"
import { colorOf, type SkillIconKey } from "@/lib/skill-meta"
import { checklistProgress, groupChecklist, progressPercent } from "@/lib/tracker"
import type { NoteDTO, SkillDTO } from "@/lib/types"
import { formatMinutes, plural } from "@/lib/utils"
import { FONT, styleKey, type FontShaper } from "./pdf-fonts"
import { highlightLines } from "./pdf-highlight"
import { iconSvg } from "./pdf-icons"
import { safeImageSrc, type PdfImage } from "./pdf-images"

export type PaperSize = "A4" | "LETTER"

/** "45 min", "1h 35m". */
const readingTime = (minutes: number) => (minutes < 60 ? `${minutes} min` : formatMinutes(minutes))

export interface PdfOptions {
  /** Cover page and contents — whole-skill exports only. */
  cover: boolean
  takeaways: boolean
  flashcards: boolean
  /** Start each lesson on a new page. */
  newPage: boolean
  paper: PaperSize
}

export interface PdfLesson {
  note: NoteDTO
  /** The note's lesson number in its skill; index trackers have none. */
  number: number | null
}

export interface PdfSource {
  scope: "skill" | "note"
  title: string
  skill: Pick<SkillDTO, "name" | "description" | "color" | "icon"> | null
  lessons: PdfLesson[]
  options: PdfOptions
}

// ───────────── Palette (the app's light theme) ─────────────

const INK = {
  fg: "#0e1220",
  fg2: "#474e66",
  fg3: "#737a93",
  border: "#e3e6ee",
  borderStrong: "#d2d6e2",
  surface: "#f3f4f9",
  code: "#f7f8fb",
  codeHead: "#eceef4",
  link: "#4f3fe0",
  primary: "#5b4cf0",
  success: "#12a150",
  inlineCode: "#efedfd",
}

const HIGHLIGHT: Record<string, string> = {
  yellow: "#fdf0a0",
  green: "#c3f3d2",
  blue: "#cfe1fd",
  pink: "#fbd3ea",
  purple: "#e2dcfe",
  orange: "#fedcbc",
}

const TEXT_COLOR: Record<string, string> = {
  red: "#d42a2a",
  orange: "#d1500a",
  amber: "#a35f00",
  green: "#15803d",
  teal: "#0f7f77",
  blue: "#2059d8",
  violet: "#6d3be0",
  pink: "#c81e6a",
  gray: "#636a7e",
}

const CALLOUT_INK: Record<CalloutVariant, [color: string, ink: string]> = {
  info: ["#2f80ed", "#1d5fc4"],
  tip: ["#12a150", "#0b7a3b"],
  important: ["#6e5ff2", "#4f3fe0"],
  warning: ["#e8a20b", "#8f5d00"],
  danger: ["#e5484d", "#c62a2f"],
  note: ["#737a93", "#474e66"],
}

function rgba(value: string): [number, number, number, number] | null {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(value)
  if (hex) {
    let h = hex[1]
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("")
    if (h.length !== 6 && h.length !== 8) return null
    const n = parseInt(h.slice(0, 6), 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1]
  }
  const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+)(%?))?\s*\)$/i.exec(value)
  if (fn) return [+fn[1], +fn[2], +fn[3], fn[4] ? (fn[5] ? +fn[4] / 100 : +fn[4]) : 1]
  return null
}

const toHex = (channels: number[]) =>
  "#" + channels.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")

/** `color` at `amount` opacity over white paper. */
function tint(color: string, amount: number): string {
  const c = rgba(color)
  return c ? toHex([0, 1, 2].map((i) => 255 + (c[i] - 255) * amount * c[3])) : color
}

/** Editor colours (palette variables or literal colours) as paper colours. */
function paperColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const v = value.trim()
  const named = /^var\(--(tc|hl)-([a-z]+)\)$/i.exec(v)
  if (named) return (named[1].toLowerCase() === "tc" ? TEXT_COLOR : HIGHLIGHT)[named[2].toLowerCase()]
  return rgba(v) ? tint(v, 1) : undefined
}

function externalLink(value: unknown): string | undefined {
  const href = typeof value === "string" ? value.trim() : ""
  if (/^(https?:|mailto:)/i.test(href)) return href
  if (href.startsWith("/") && !href.startsWith("//")) return window.location.origin + href
  return undefined
}

// ───────────── Layout constants ─────────────

const PAPER: Record<PaperSize, [number, number]> = { A4: [595.28, 841.89], LETTER: [612, 792] }
const MARGIN = { x: 54, top: 66, bottom: 58 }
const BODY = 10.5
/** Marks the parts of a block that must stay with what follows it (see `pageBreakBefore`). */
const KEEP = "keepWithNext"

type Inline = Record<string, unknown> & { text: string }
type Align = "left" | "center" | "right" | "justify"

const alignOf = (value: unknown): Align | undefined =>
  value === "center" || value === "right" || value === "justify" ? value : undefined

interface LessonScope {
  id: string
  slug: (text: string) => string
  /** Heading anchors (#slug) in this note → PDF destinations. */
  anchors: Map<string, string>
}

/** How text flows inside the current block. */
interface Flow {
  size: number
  width: number
  gap: number
  depth: number
  lesson: LessonScope
  bold?: boolean
  italics?: boolean
  color?: string
  strike?: boolean
}

interface BoxStyle {
  fill: string
  /** Outline colour, or null for none. */
  border: string | null
  /** The left edge's colour and width — callouts, quotes and takeaways get a thick accent bar. */
  left?: string
  leftWidth?: number
  padLeft?: number
  padRight?: number
  padY?: number
}

export interface BuiltPdf {
  definition: TDocumentDefinitions
  /** Images that couldn't be loaded (they're listed as links instead). */
  missingImages: number
  /** Known once the PDF has been laid out. */
  pageCount: () => number
}

class PdfBuilder {
  private readonly accent: { base: string; ink: string; tint: string; line: string }
  private readonly page: { width: number; height: number; content: number }
  private readonly imageDict: Record<string, Uint8Array> = {}
  private readonly imageKeys = new Map<string, string>()
  // Lesson title nodes; pdfmake records where each was laid out (`positions`), which the running header reads.
  private readonly markers: { node: object; title: string }[] = []
  private missingImages = 0
  private pages = 0

  constructor(
    private readonly source: PdfSource,
    private readonly shaper: FontShaper,
    private readonly images: Map<string, PdfImage | null>,
  ) {
    const c = colorOf(source.skill?.color ?? "violet")
    this.accent = { base: c.base, ink: c.light, tint: tint(c.base, 0.08), line: tint(c.base, 0.45) }
    const [width, height] = PAPER[source.options.paper]
    this.page = { width, height, content: width - MARGIN.x * 2 }
  }

  // ───────────── Text ─────────────

  private runs(text: string, style: { mono?: boolean; bold?: boolean; italics?: boolean } = {}, props: Record<string, unknown> = {}): Inline[] {
    // Code is set without ligatures: JetBrains Mono draws `=>` as one arrow, which would copy out of the PDF wrong.
    const features = style.mono ? { fontFeatures: { liga: false, calt: false } } : {}
    return this.shaper
      .runs(text, style.mono ? "mono" : "sans", styleKey(style.bold, style.italics))
      .map((r) => ({ text: r.text, font: r.font, bold: Boolean(style.bold), italics: Boolean(style.italics), ...features, ...props }))
  }

  /** Plain text with `code` spans and line breaks — takeaways and flashcards. */
  private plain(text: string, size: number, style: { bold?: boolean } = {}): Inline[] {
    return text.split(/(`[^`\n]+`)/g).flatMap((part) =>
      part.length > 2 && part.startsWith("`") && part.endsWith("`")
        ? this.runs(part.slice(1, -1), { mono: true }, { background: INK.inlineCode, color: INK.link, fontSize: size * 0.86 })
        : part
          ? this.runs(part, style)
          : [],
    )
  }

  private inline(nodes: DocNode[] | undefined, flow: Flow): Inline[] {
    const out: Inline[] = []
    for (const node of nodes ?? []) {
      if (node.type === "hardBreak") {
        out.push({ text: "\n" })
        continue
      }
      if (node.type !== "text") {
        out.push(...this.inline(node.content, flow))
        continue
      }
      if (!node.text) continue
      const marks = node.marks ?? []
      const mark = (type: string) => marks.find((m) => m.type === type)
      const bold = flow.bold || Boolean(mark("bold"))
      const italics = flow.italics || Boolean(mark("italic"))
      const code = Boolean(mark("code"))
      const props: Record<string, unknown> = {}
      const decoration: string[] = []
      if (mark("underline")) decoration.push("underline")
      if (mark("strike") || flow.strike) decoration.push("lineThrough")
      if (mark("subscript")) props.sub = true
      if (mark("superscript")) props.sup = true
      const highlight = mark("highlight")
      if (highlight) props.background = paperColor(highlight.attrs?.color) ?? HIGHLIGHT.yellow
      const color = paperColor(mark("textStyle")?.attrs?.color)
      if (color) props.color = color
      const link = mark("link")
      if (link) {
        const href = String(link.attrs?.href ?? "").trim()
        const destination = href.startsWith("#") ? flow.lesson.anchors.get(decodeURIComponent(href.slice(1))) : undefined
        const url = destination ? undefined : externalLink(href)
        if (destination || url) {
          if (destination) props.linkToDestination = destination
          else props.link = url
          props.color = INK.link
          props.decorationColor = tint(INK.link, 0.45)
          decoration.push("underline")
        }
      }
      if (code) {
        props.background ??= INK.inlineCode
        props.color ??= INK.link
        props.fontSize = flow.size * 0.86
      }
      if (decoration.length) props.decoration = decoration.length === 1 ? decoration[0] : decoration
      out.push(...this.runs(node.text, { mono: code, bold, italics }, props))
    }
    return out
  }

  // ───────────── Blocks ─────────────

  private blocks(nodes: DocNode[] | undefined, flow: Flow): Content[] {
    return (nodes ?? []).flatMap((node) => this.block(node, flow))
  }

  private block(node: DocNode, flow: Flow): Content[] {
    const attrs = node.attrs ?? {}
    switch (node.type) {
      case "paragraph": {
        const text = this.inline(node.content, flow)
        if (!text.length) return [{ text: " ", fontSize: flow.size * 0.5, margin: [0, 0, 0, flow.gap] }]
        return [{ text, fontSize: flow.size, color: flow.color, alignment: alignOf(attrs.textAlign), margin: [0, 0, 0, flow.gap] } as Content]
      }
      case "heading":
        return [this.heading(node, flow)]
      case "bulletList":
      case "orderedList":
        return [this.list(node, flow)]
      case "taskList":
        return [{ stack: (node.content ?? []).map((item) => this.taskItem(item, flow)), margin: [0, 0, 0, flow.gap] }]
      case "blockquote":
        return [this.quote(node, flow)]
      case "callout":
        return [this.callout(node, flow)]
      case "codeBlock":
        return [this.code(docToText(node), String(attrs.language || "plaintext"), flow)]
      case "terminal":
        return [this.terminal(node, flow)]
      case "horizontalRule":
        return [{ canvas: [{ type: "line", x1: 0, y1: 0, x2: flow.width, y2: 0, lineWidth: 0.75, lineColor: INK.borderStrong }], margin: [0, 8, 0, 12] }]
      case "image":
        return this.image(attrs, flow)
      case "table":
        return this.table(node, flow)
      default:
        return this.blocks(node.content, flow)
    }
  }

  private heading(node: DocNode, flow: Flow): Content {
    const level = Math.min(3, Math.max(1, Number(node.attrs?.level) || 2))
    const size = [16, 13.5, 11.5][level - 1]
    const margin: Margins = [[0, 14, 0, 6], [0, 12, 0, 5], [0, 9, 0, 4]][level - 1] as Margins
    const plain = docToText(node).trim()
    const heading: Record<string, unknown> = {
      text: this.inline(node.content, { ...flow, size, bold: true }),
      fontSize: size,
      bold: true,
      color: INK.fg,
      lineHeight: 1.25,
      alignment: alignOf(node.attrs?.textAlign),
      margin,
      headlineLevel: 2,
    }
    if (plain) {
      heading.id = `${flow.lesson.id}-${flow.lesson.slug(plain)}`
      if (level <= 2) Object.assign(heading, { outline: true, outlineParentId: flow.lesson.id, outlineText: plain })
    }
    return heading as unknown as Content
  }

  private list(node: DocNode, flow: Flow): Content {
    // Room the markers take ("•", "12."); a generous guess only makes boxes in list items a little narrower.
    const last = (Number(node.attrs?.start) || 1) + (node.content?.length ?? 0)
    const marker = node.type === "orderedList" ? Math.max(18, (String(last).length + 1.8) * flow.size * 0.6) : 18
    const inner: Flow = { ...flow, gap: 2.5, depth: flow.depth + 1, width: flow.width - marker }
    const items = (node.content ?? []).map((li) => {
      const blocks = this.blocks(li.content, inner)
      return blocks.length === 0 ? { text: " " } : blocks.length === 1 ? blocks[0] : { stack: blocks }
    })
    const shared = { markerColor: INK.fg3, fontSize: flow.size, color: flow.color, margin: [0, 0, 0, flow.gap] as Margins }
    if (node.type === "orderedList") return { ol: items, start: Number(node.attrs?.start) || 1, ...shared } as Content
    return { ul: items, type: (["disc", "circle", "square"] as const)[flow.depth % 3], ...shared } as Content
  }

  private checkbox(done: boolean, size: number): CanvasElement[] {
    const s = size * 0.86
    const box: CanvasElement[] = [
      { type: "rect", x: 0, y: 0, w: s, h: s, r: 2, lineWidth: 0.9, lineColor: done ? this.accent.base : INK.borderStrong, color: done ? this.accent.base : "#ffffff" },
    ]
    if (done) {
      box.push({
        type: "polyline",
        points: [
          { x: s * 0.25, y: s * 0.53 },
          { x: s * 0.44, y: s * 0.71 },
          { x: s * 0.76, y: s * 0.31 },
        ],
        lineWidth: 1.25,
        lineColor: "#ffffff",
        lineCap: "round",
      })
    }
    return box
  }

  /** A checkbox column that lines up with the first line of text beside it. */
  private checkRow(done: boolean, size: number, content: Content, margin: Margins): Content {
    const offset = (size * 1.5 - size * 0.86) / 2
    return { columns: [{ width: size * 0.86 + 1, canvas: this.checkbox(done, size), margin: [0, offset, 0, 0] }, { width: "*", stack: [content] }], columnGap: 6, margin } as Content
  }

  private taskItem(item: DocNode, flow: Flow): Content {
    const done = Boolean(item.attrs?.checked)
    const blocks = this.blocks(item.content, { ...flow, gap: 2.5, width: flow.width - 18, color: done ? INK.fg3 : flow.color, strike: done || flow.strike })
    return this.checkRow(done, flow.size, blocks.length === 1 ? blocks[0] : { stack: blocks }, [0, 0, 0, 1])
  }

  /**
   * A one-cell table drawn as a box. Its column gets an exact width — a `*` column would stretch to
   * fit its longest word and push the box off the page; a fixed one wraps (and splits) long words.
   */
  private box(flow: Flow, style: BoxStyle, margin: Margins, content: (inner: Flow) => Content[], extra: Record<string, unknown> = {}): Content {
    const { fill, border, left = border ?? fill, leftWidth = border ? 0.75 : 0, padLeft = 11, padRight = 11, padY = 8 } = style
    const right = border ? 0.75 : 0
    const inner = Math.max(40, flow.width - padLeft - padRight - leftWidth - right)
    const layout: CustomTableLayout = {
      hLineWidth: () => (border ? 0.75 : 0),
      vLineWidth: (i) => (i === 0 ? leftWidth : right),
      hLineColor: () => border ?? fill,
      vLineColor: (i) => (i === 0 ? left : (border ?? fill)),
      fillColor: () => fill,
      paddingLeft: () => padLeft,
      paddingRight: () => padRight,
      paddingTop: () => padY,
      paddingBottom: () => padY - 2,
    }
    return { table: { widths: [inner], body: [[{ stack: content({ ...flow, width: inner }) }]] }, layout, margin, ...extra } as Content
  }

  private quote(node: DocNode, flow: Flow): Content {
    return this.box(flow, { fill: "#ffffff", border: null, left: INK.primary, leftWidth: 2.5, padRight: 0, padY: 3 }, [0, 1, 0, flow.gap + 2], (inner) =>
      this.blocks(node.content, { ...inner, gap: 3, italics: true, color: INK.fg2 }),
    )
  }

  private callout(node: DocNode, flow: Flow): Content {
    const variant = calloutOf(node.attrs?.variant)
    const [color, ink] = CALLOUT_INK[variant]
    const { label, icon } = CALLOUTS[variant]
    const title = {
      columns: [
        { svg: iconSvg(icon, color), width: flow.size * 0.95, margin: [0, flow.size * 0.12, 0, 0] },
        { width: "*", text: this.runs(label, { bold: true }), bold: true, color: ink, fontSize: flow.size * 0.88 },
      ],
      columnGap: 5,
      margin: [0, 0, 0, 3],
    } as Content
    return this.box(flow, { fill: tint(color, 0.07), border: tint(color, 0.3), left: color, leftWidth: 2.5 }, [0, 2, 0, flow.gap + 3], (inner) => [
      title,
      ...this.blocks(node.content, { ...inner, gap: 3 }),
    ])
  }

  private codeTable(header: Content, rows: Inline[][], size: number, head: string, flow: Flow): Content {
    const body = rows.map((text) => [{ text: text.length ? text : " ", fontSize: size, lineHeight: 1.38, preserveLeadingSpaces: true }])
    const layout: CustomTableLayout = {
      hLineWidth: (i, node) => (i <= 1 || i === node.table.body.length ? 0.75 : 0),
      vLineWidth: () => 0.75,
      hLineColor: () => INK.border,
      vLineColor: () => INK.border,
      fillColor: (i) => (i === 0 ? head : INK.code),
      paddingLeft: () => 10,
      paddingRight: () => 10,
      paddingTop: (i) => (i === 0 ? 4 : i === 1 ? 7 : 0),
      paddingBottom: (i, node) => (i === 0 ? 4 : i === node.table.body.length - 1 ? 7 : 0),
    }
    // A fixed width (see `box`) makes long lines wrap — and over-long tokens split — inside the box.
    const width = Math.max(40, flow.width - 20 - 1.5)
    return { table: { widths: [width], headerRows: 1, keepWithHeaderRows: 1, body: [[header], ...body] }, layout, margin: [0, 2, 0, flow.gap + 4] } as Content
  }

  private code(code: string, language: string, flow: Flow): Content {
    const meta = languageMeta(language)
    const size = Math.min(8.6, flow.size * 0.82)
    const rows = highlightLines(code, language).map((line) =>
      line.flatMap((run) => this.runs(run.text, { mono: true, bold: run.bold, italics: run.italics }, { color: run.color ?? INK.fg, background: run.background })),
    )
    const header = {
      columns: [
        { width: 8, canvas: [{ type: "ellipse", x: 3, y: 4.5, r1: 2.6, r2: 2.6, color: meta.color }] },
        { width: "*", text: this.runs(meta.label, { bold: true }), bold: true, fontSize: 7.5, color: INK.fg3 },
      ],
      columnGap: 3,
    } as Content
    return this.codeTable(header, rows, size, INK.codeHead, flow)
  }

  private terminal(node: DocNode, flow: Flow): Content {
    const shell = shellOf(node.attrs?.shell)
    const spec = SHELLS[shell]
    const lines = terminalLinesOf(node)
    const count = terminalCommands(lines, shell).length
    const size = Math.min(8.6, flow.size * 0.82)
    const indent = " ".repeat(spec.prompt.length + 1)
    const rows = classifyTerminalLines(lines, shell).map((line): Inline[] => {
      switch (line.kind) {
        case "command":
          return [...this.runs(`${spec.prompt} `, { mono: true, bold: true }, { color: INK.success }), ...this.runs(line.text, { mono: true }, { color: INK.fg })]
        case "comment":
          return this.runs(line.text, { mono: true, italics: true }, { color: INK.fg3 })
        case "continuation":
          return this.runs(indent + line.text, { mono: true }, { color: INK.fg })
        default:
          return []
      }
    })
    const dots: CanvasElement[] = (
      [
        ["#ff5f57", 3],
        ["#febc2e", 10.5],
        ["#28c840", 18],
      ] as const
    ).map(([color, x]) => ({ type: "ellipse", x, y: 4.5, r1: 2.6, r2: 2.6, color }))
    const header = {
      columns: [
        { width: 23, canvas: dots },
        { width: "*", text: this.runs(`${spec.label} · ${plural(count, "command")}`, { bold: true }), bold: true, fontSize: 7.5, color: INK.fg3 },
      ],
      columnGap: 4,
    } as Content
    return this.codeTable(header, rows, size, "#e7e9f1", flow)
  }

  private image(attrs: Record<string, unknown>, flow: Flow): Content[] {
    const src = safeImageSrc(attrs.src)
    if (!src) return []
    const image = this.images.get(src)
    const alt = typeof attrs.alt === "string" ? attrs.alt.trim() : ""
    if (!image) {
      this.missingImages += 1
      const where = /^https?:/i.test(src) ? src : ""
      const label = [...this.runs("Image not included", { bold: true }, { color: INK.fg2 }), ...this.runs(alt ? ` — ${alt}` : "", {}, { color: INK.fg3 })]
      const content: Content[] = [{ text: label, fontSize: 8.5 } as Content]
      if (where) content.push({ text: this.runs(where, {}, { link: where, color: INK.link }), fontSize: 8 } as Content)
      return [this.box(flow, { fill: INK.surface, border: INK.border, padY: 7 }, [0, 2, 0, flow.gap + 2], () => content, { unbreakable: true })]
    }
    let key = this.imageKeys.get(src)
    if (!key) {
      key = `img${this.imageKeys.size + 1}`
      this.imageKeys.set(src, key)
      this.imageDict[key] = image.data
    }
    // CSS pixels → points (¾), never wider than the column or taller than ~half a page.
    const maxHeight = (this.page.height - MARGIN.top - MARGIN.bottom) * 0.55
    return [{ image: key, fit: [Math.min(flow.width, image.width * 0.75), Math.min(maxHeight, image.height * 0.75)], alignment: "center", margin: [0, 3, 0, flow.gap + 4] }]
  }

  private table(node: DocNode, flow: Flow): Content[] {
    const rows = (node.content ?? []).filter((r) => r.type === "tableRow")
    if (!rows.length) return []
    type Cell = { node: DocNode; colSpan: number; rowSpan: number }
    const grid: (Cell | "covered" | undefined)[][] = rows.map(() => [])
    rows.forEach((row, r) => {
      let c = 0
      for (const cell of row.content ?? []) {
        while (grid[r][c]) c++
        const colSpan = Math.max(1, Number(cell.attrs?.colspan) || 1)
        const rowSpan = Math.max(1, Math.min(rows.length - r, Number(cell.attrs?.rowspan) || 1))
        grid[r][c] = { node: cell, colSpan, rowSpan }
        for (let dr = 0; dr < rowSpan; dr++) for (let dc = 0; dc < colSpan; dc++) if (dr || dc) grid[r + dr][c + dc] = "covered"
        c += colSpan
      }
    })
    const cols = Math.max(1, ...grid.map((row) => row.length))
    const size = flow.size * (cols > 5 ? 0.8 : 0.9)
    // Equal, fixed columns — like the reader's `table-layout: fixed` — so long words wrap instead of widening the table.
    const colWidth = Math.max(16, (flow.width - cols * 12 - (cols + 1) * 0.75) / cols)
    const header = (rows[0].content ?? []).length > 0 && (rows[0].content ?? []).every((c) => c.type === "tableHeader")
    const body = grid.map((row) =>
      Array.from({ length: cols }, (_, c) => {
        const cell = row[c]
        if (cell === "covered") return {}
        if (!cell) return { text: "" }
        const th = cell.node.type === "tableHeader"
        const blocks = this.blocks(cell.node.content, { ...flow, size, gap: 2, width: colWidth * cell.colSpan + (cell.colSpan - 1) * 12.75, bold: th || flow.bold })
        return {
          stack: blocks.length ? blocks : [{ text: "" }],
          colSpan: cell.colSpan > 1 ? cell.colSpan : undefined,
          rowSpan: cell.rowSpan > 1 ? cell.rowSpan : undefined,
          fillColor: th ? INK.surface : undefined,
        }
      }),
    )
    const layout: CustomTableLayout = {
      hLineWidth: () => 0.75,
      vLineWidth: () => 0.75,
      hLineColor: () => INK.border,
      vLineColor: () => INK.border,
      paddingLeft: () => 6,
      paddingRight: () => 6,
      paddingTop: () => 5,
      paddingBottom: () => 3,
    }
    return [{ table: { widths: Array(cols).fill(colWidth), headerRows: header ? 1 : 0, body }, layout, margin: [0, 2, 0, flow.gap + 4] } as Content]
  }

  // ───────────── Lessons ─────────────

  private lessonHead(lesson: PdfLesson, id: string): Content {
    const { note, number } = lesson
    const tracker = note.kind === "tracker"
    const single = this.source.scope === "note"
    const label = tracker ? "INDEX TRACKER" : number ? `LESSON ${padLesson(number)}` : "NOTE"
    const eyebrow = single && this.source.skill ? `${this.source.skill.name.toUpperCase()}  ·  ${label}` : label
    let meta: string[]
    if (tracker) {
      const progress = checklistProgress(note.checklist)
      meta = [`${progressPercent(progress)}% complete`, `${progress.done} of ${plural(progress.total, "topic")} done`]
    } else {
      meta = [`${note.stats.readingMinutes} min read`]
      if (note.flashcards.length) meta.push(plural(note.flashcards.length, "flashcard"))
    }
    meta.push(`Updated ${format(new Date(note.updatedAt), "d MMM yyyy")}`)

    const title = {
      text: this.runs(note.title, { bold: true }),
      id,
      fontSize: 21,
      bold: true,
      lineHeight: 1.2,
      color: INK.fg,
      outline: true,
      outlineText: number ? `${number}. ${note.title}` : note.title,
      margin: [0, 0, 0, 5] as Margins,
      style: KEEP,
    }
    this.markers.push({ node: title, title: note.title })
    const parts: Content[] = [
      { text: this.runs(eyebrow, { bold: true }), fontSize: 7.5, bold: true, color: this.accent.ink, characterSpacing: 0.9, margin: [0, 0, 0, 6], style: KEEP } as Content,
      title as unknown as Content,
      { text: this.runs(meta.join("  ·  ")), fontSize: 8.5, color: INK.fg3, style: KEEP } as Content,
    ]
    if (note.tags.length) {
      parts.push({ text: this.runs(note.tags.map((t) => `#${t}`).join("   ")), fontSize: 8.5, color: this.accent.ink, margin: [0, 3, 0, 0], style: KEEP } as Content)
    }
    parts.push({ canvas: [{ type: "line", x1: 0, y1: 0, x2: this.page.content, y2: 0, lineWidth: 0.75, lineColor: INK.border }], margin: [0, 10, 0, 16], style: KEEP } as Content)
    return { stack: parts, unbreakable: true, headlineLevel: 1 } as Content
  }

  private takeaways(note: NoteDTO, flow: Flow): Content[] {
    const lines = takeawayLines(note.summary)
    if (!this.source.options.takeaways || !lines.length) return []
    const title = { text: this.runs("KEY TAKEAWAYS", { bold: true }), fontSize: 7.5, bold: true, color: this.accent.ink, characterSpacing: 0.8, margin: [0, 1, 0, 6] } as Content
    const list = { ul: lines.map((l) => ({ text: this.plain(l, 10), margin: [0, 0, 0, 2.5] })), markerColor: this.accent.base, fontSize: 10, color: INK.fg } as Content
    return [this.box(flow, { fill: this.accent.tint, border: null, left: this.accent.base, leftWidth: 2.5, padLeft: 13, padRight: 13, padY: 10 }, [0, 0, 0, 16], () => [title, list])]
  }

  private flashcards(note: NoteDTO, scope: LessonScope): Content[] {
    if (!this.source.options.flashcards || !note.flashcards.length) return []
    const qa = (this.page.content - 14 - 8 - 14 * 2) / 2
    const head = (label: string) => ({ text: this.runs(label, { bold: true }), bold: true, fontSize: 7.5, color: INK.fg3, characterSpacing: 0.5 })
    const rows = note.flashcards.map((card, i) => [
      { text: this.runs(String(i + 1)), fontSize: 8.5, color: INK.fg3 },
      { text: this.plain(card.question, 9.5, { bold: true }), fontSize: 9.5, color: INK.fg },
      { text: this.plain(card.answer, 9.5), fontSize: 9.5, color: INK.fg2 },
    ])
    const layout: CustomTableLayout = {
      hLineWidth: (i, node) => (i === 0 || i === node.table.body.length ? 0 : 0.75),
      vLineWidth: () => 0,
      hLineColor: (i) => (i === 1 ? INK.borderStrong : INK.border),
      fillColor: (i) => (i > 0 && i % 2 === 0 ? "#fafbfd" : null),
      paddingLeft: (i) => (i === 0 ? 2 : 8),
      paddingRight: () => 6,
      paddingTop: () => 6,
      paddingBottom: () => 4,
    }
    return [
      {
        text: [...this.runs("Flashcards", { bold: true }), ...this.runs(`  ${note.flashcards.length}`, {}, { color: INK.fg3, fontSize: 10, bold: false })],
        fontSize: 13,
        bold: true,
        id: `${scope.id}-flashcards`,
        outline: true,
        outlineParentId: scope.id,
        outlineText: "Flashcards",
        margin: [0, 16, 0, 6],
        headlineLevel: 2,
      } as Content,
      {
        // Fixed widths: [#, question, answer] minus each column's padding (2+6, 8+6, 8+6).
        table: { headerRows: 1, dontBreakRows: true, widths: [14, qa, qa], body: [[head("#"), head("QUESTION"), head("ANSWER")], ...rows] },
        layout,
      } as Content,
    ]
  }

  private trackerBody(note: NoteDTO): Content[] {
    const progress = checklistProgress(note.checklist)
    const pct = progressPercent(progress)
    const width = this.page.content
    const fill = pct === 100 ? INK.success : this.accent.base
    const out: Content[] = [
      {
        canvas: [
          { type: "rect", x: 0, y: 0, w: width, h: 7, r: 3.5, color: INK.surface },
          ...(progress.done ? [{ type: "rect", x: 0, y: 0, w: Math.max(7, (width * progress.done) / Math.max(1, progress.total)), h: 7, r: 3.5, color: fill }] : []),
        ],
        margin: [0, 0, 0, 14],
      } as Content,
    ]
    if (!note.checklist.length) out.push({ text: this.runs("No topics yet."), color: INK.fg3, italics: true })
    for (const group of groupChecklist(note.checklist)) {
      if (group.section) {
        const p = checklistProgress(group.topics)
        out.push({
          text: [...this.runs(group.section.title, { bold: true }), ...this.runs(`   ${p.done}/${p.total}`, {}, { color: INK.fg3, fontSize: 8.5, bold: false })],
          fontSize: 11.5,
          bold: true,
          color: INK.fg,
          margin: [0, 10, 0, 5],
          headlineLevel: 2,
        } as Content)
      }
      for (const topic of group.topics) {
        const text = { text: this.runs(topic.title), fontSize: 10, color: topic.done ? INK.fg3 : INK.fg } as Content
        out.push(this.checkRow(topic.done, 10, text, [group.section ? 4 : 0, 0, 0, 3]))
      }
    }
    return out
  }

  private lesson(item: PdfLesson, index: number): Content[] {
    const id = `lesson-${index + 1}`
    const { note } = item
    const scope: LessonScope = {
      id,
      slug: createSlugger(),
      anchors: new Map(extractHeadings(note.content).map((h) => [h.id, `${id}-${h.id}`])),
    }
    const flow: Flow = { size: BODY, width: this.page.content, gap: 7, depth: 0, lesson: scope }
    const out: Content[] = [this.lessonHead(item, id)]
    if (note.kind === "tracker") return [...out, ...this.trackerBody(note)]

    out.push(...this.takeaways(note, flow))
    if (isDocEmpty(note.content)) out.push({ text: this.runs("No content yet.", { italics: true }), color: INK.fg3, margin: [0, 0, 0, 8] } as Content)
    else out.push(...this.blocks(note.content.content, flow))
    if (note.source) {
      const url = /^https?:\/\//i.test(note.source) ? note.source : undefined
      out.push({
        text: [...this.runs("Source  "), ...this.runs(note.source, {}, url ? { link: url, color: INK.link } : { color: INK.fg2 })],
        fontSize: 8.5,
        color: INK.fg3,
        margin: [0, 10, 0, 0],
      } as Content)
    }
    out.push(...this.flashcards(note, scope))
    return out
  }

  // ───────────── Cover & contents ─────────────

  private cover(): Content[] {
    const skill = this.source.skill
    if (!skill) return []
    const notes = this.source.lessons.filter((l) => l.note.kind !== "tracker").map((l) => l.note)
    const trackers = this.source.lessons.filter((l) => l.note.kind === "tracker").map((l) => l.note)
    const stats: [string, string][] = [
      [String(notes.length), notes.length === 1 ? "lesson" : "lessons"],
      [readingTime(notes.reduce((sum, n) => sum + n.stats.readingMinutes, 0)), "reading time"],
      [String(notes.reduce((sum, n) => sum + n.flashcards.length, 0)), "flashcards"],
    ]
    if (trackers.length) {
      const progress = checklistProgress(trackers.flatMap((t) => t.checklist))
      stats.push([`${progressPercent(progress)}%`, "of topics done"])
    }
    const Icon = SKILL_ICONS[skill.icon as SkillIconKey] ?? SKILL_ICONS.book
    const band = this.page.height * 0.42
    return [
      { svg: iconSvg(Icon, this.accent.ink, 1.75), width: 38, margin: [0, 64, 0, 24] } as Content,
      { text: this.runs("SKILL NOTES", { bold: true }), bold: true, fontSize: 8, color: this.accent.ink, characterSpacing: 1.4, margin: [0, 0, 0, 10] } as Content,
      { text: this.runs(skill.name, { bold: true }), bold: true, fontSize: 32, lineHeight: 1.12, color: INK.fg, margin: [0, 0, 0, 12] } as Content,
      skill.description ? ({ text: this.runs(skill.description), fontSize: 12, lineHeight: 1.45, color: INK.fg2 } as Content) : { text: "" },
      {
        columns: stats.map(([value, label]) => ({
          width: "auto",
          stack: [
            { text: this.runs(value, { bold: true }), bold: true, fontSize: 20, color: INK.fg },
            { text: this.runs(label), fontSize: 8.5, color: INK.fg3, margin: [0, 2, 0, 0] },
          ],
        })),
        columnGap: 36,
        absolutePosition: { x: MARGIN.x, y: band + 40 },
      } as Content,
      {
        stack: [
          { text: this.runs("Exported from Mnemo", { bold: true }), bold: true, fontSize: 9, color: INK.fg2 },
          { text: this.runs(format(new Date(), "d MMMM yyyy")), fontSize: 9, color: INK.fg3, margin: [0, 2, 0, 0] },
        ],
        absolutePosition: { x: MARGIN.x, y: this.page.height - MARGIN.bottom - 40 },
      } as Content,
    ]
  }

  private contents(): Content[] {
    const rows = this.source.lessons.map((item, i) => {
      const id = `lesson-${i + 1}`
      const { note, number } = item
      const tracker = note.kind === "tracker"
      const meta = tracker
        ? `Index tracker · ${progressPercent(checklistProgress(note.checklist))}% complete`
        : [`${note.stats.readingMinutes} min`, note.flashcards.length ? plural(note.flashcards.length, "flashcard") : ""].filter(Boolean).join(" · ")
      const marker: Content = tracker
        ? ({ svg: iconSvg(ListChecks, this.accent.ink), width: 11, margin: [0, 2, 0, 0] } as Content)
        : ({ text: this.runs(padLesson(number ?? i + 1), { mono: true, bold: true }), fontSize: 9, color: this.accent.ink, margin: [0, 1.5, 0, 0], linkToDestination: id } as Content)
      return [
        marker,
        {
          stack: [
            { text: this.runs(note.title), fontSize: 10.5, color: INK.fg, linkToDestination: id },
            { text: this.runs(meta), fontSize: 8, color: INK.fg3, margin: [0, 1, 0, 0], linkToDestination: id },
          ],
        },
        { pageReference: id, fontSize: 10, color: INK.fg2, alignment: "right", margin: [0, 1, 0, 0] },
      ]
    })
    const layout: CustomTableLayout = {
      hLineWidth: (i, node) => (i > 0 && i < node.table.body.length ? 0.5 : 0),
      vLineWidth: () => 0,
      hLineColor: () => INK.border,
      paddingLeft: () => 0,
      paddingRight: () => 0,
      paddingTop: () => 6,
      paddingBottom: () => 5,
    }
    return [
      { text: this.runs("Contents", { bold: true }), bold: true, fontSize: 20, id: "contents", outline: true, outlineText: "Contents", pageBreak: "before", margin: [0, 0, 0, 4] } as Content,
      { text: this.runs(`${plural(this.source.lessons.length, "item")} in lesson order`), fontSize: 9, color: INK.fg3, margin: [0, 0, 0, 16] } as Content,
      { table: { widths: [26, this.page.content - 60, 34], dontBreakRows: true, body: rows }, layout } as Content,
    ]
  }

  // ───────────── Page furniture ─────────────

  /**
   * The lesson a page belongs to: the first one that starts on it or, when none does, the one
   * carrying on from an earlier page. Packed exports can start several lessons on one page.
   */
  private lessonOn(page: number): string | null {
    let carried: string | null = null
    for (const marker of this.markers) {
      const start = (marker.node as { positions?: { pageNumber: number }[] }).positions?.[0]?.pageNumber
      if (start === undefined || start > page) break
      if (start === page) return marker.title
      carried = marker.title
    }
    return carried
  }

  private header(page: number): Content | null {
    const lesson = this.lessonOn(page)
    if (!lesson) return null
    const left = this.source.skill?.name ?? "Mnemo"
    const right = lesson.length > 70 ? `${lesson.slice(0, 68).trimEnd()}…` : lesson
    return {
      stack: [
        {
          columns: [
            { width: "*", text: this.runs(left, { bold: true }), bold: true },
            { width: "auto", text: this.runs(right), alignment: "right" },
          ],
          columnGap: 16,
        },
        { canvas: [{ type: "line", x1: 0, y1: 5, x2: this.page.content, y2: 5, lineWidth: 0.5, lineColor: INK.border }] },
      ],
      fontSize: 7.5,
      color: INK.fg3,
      margin: [MARGIN.x, 28, MARGIN.x, 0],
    } as Content
  }

  private footer(page: number, count: number, coverPage: boolean): Content | null {
    this.pages = count
    if (coverPage && page === 1) return null
    return {
      columns: [
        { width: "*", text: this.runs("Mnemo") },
        { width: "auto", text: this.runs(`${page} / ${count}`), alignment: "right" },
      ],
      fontSize: 7.5,
      color: INK.fg3,
      margin: [MARGIN.x, 22, MARGIN.x, 0],
    } as Content
  }

  build(): BuiltPdf {
    const { source } = this
    const hasCover = source.scope === "skill" && source.options.cover && Boolean(source.skill)
    // Fixed text in headers and footers is shaped now so its fonts get loaded.
    this.runs("Mnemo 0123456789 / …", { bold: true })
    this.runs("Mnemo 0123456789 / …")

    const content: Content[] = []
    if (hasCover) content.push(...this.cover(), ...this.contents())
    source.lessons.forEach((lesson, i) => {
      const body = this.lesson(lesson, i)
      const first = body[0] as unknown as Record<string, unknown>
      if (hasCover || (i > 0 && source.options.newPage)) first.pageBreak = "before"
      else if (i > 0) content.push({ canvas: [{ type: "line", x1: 0, y1: 0, x2: this.page.content, y2: 0, lineWidth: 1, lineColor: this.accent.line, dash: { length: 3, space: 3 } }], margin: [0, 18, 0, 22] })
      content.push(...body)
    })

    const definition: TDocumentDefinitions = {
      pageSize: { width: this.page.width, height: this.page.height },
      pageMargins: [MARGIN.x, MARGIN.top, MARGIN.x, MARGIN.bottom],
      info: {
        title: source.title,
        author: "Mnemo",
        subject: source.skill ? `${source.skill.name} — notes` : "Notes",
        creator: "Mnemo",
        producer: "Mnemo",
      },
      displayTitle: true,
      language: document.documentElement.lang || "en",
      defaultStyle: { font: FONT.sans, fontSize: BODY, lineHeight: 1.5, lineHeightMode: "css", color: INK.fg },
      styles: { [KEEP]: {} },
      images: this.imageDict,
      content,
      background: hasCover
        ? (page, size) =>
            page === 1
              ? ({
                  canvas: [
                    { type: "rect", x: 0, y: 0, w: size.width, h: size.height * 0.42, color: this.accent.tint },
                    { type: "rect", x: 0, y: size.height * 0.42, w: size.width, h: 3, color: this.accent.base },
                  ],
                } as Content)
              : null
        : undefined,
      header: (page) => this.header(page),
      footer: (page, count) => this.footer(page, count, hasCover),
      // Keep headings (and lesson titles) with what follows them instead of stranding them at a page's foot.
      pageBreakBefore: (node, nodes) => {
        if (!node.headlineLevel) return false
        return nodes.getFollowingNodesOnPage().every((n) => n.style === KEEP)
      },
    }
    return { definition, missingImages: this.missingImages, pageCount: () => this.pages }
  }
}

export function buildPdf(source: PdfSource, shaper: FontShaper, images: Map<string, PdfImage | null>): BuiltPdf {
  return new PdfBuilder(source, shaper, images).build()
}
