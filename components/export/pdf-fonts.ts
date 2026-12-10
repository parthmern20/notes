// Fonts for PDF export. PDFs embed their fonts, and a font only draws the characters it has, so text is
// split into runs: the app's fonts (Geist, JetBrains Mono) first, DejaVu for symbols, Greek, arrows and
// box drawing, Noto Emoji for emoji. scripts/copy-pdf-fonts.mjs writes which characters each family has
// to public/pdf-fonts/manifest.json, so only the fonts a document actually uses are downloaded.
import type { TFontDictionary } from "pdfmake/interfaces"

export type FontFamilyKey = "sans" | "mono" | "symbols" | "symbolsMono" | "emoji"
export type FontStyleKey = "normal" | "bold" | "italics" | "bolditalics"

interface FamilyManifest {
  files: Partial<Record<FontStyleKey, string>>
  coverage: [number, number][]
}

interface FontManifest {
  version: string
  families: Record<FontFamilyKey, FamilyManifest>
}

const BASE_URL = "/pdf-fonts/"
const FAMILIES: FontFamilyKey[] = ["sans", "mono", "symbols", "symbolsMono", "emoji"]

/** Family names inside the PDF. */
export const FONT: Record<FontFamilyKey, string> = {
  sans: "Geist",
  mono: "JetBrainsMono",
  symbols: "DejaVuSans",
  symbolsMono: "DejaVuSansMono",
  emoji: "NotoEmoji",
}

export const styleKey = (bold?: boolean, italics?: boolean): FontStyleKey =>
  bold && italics ? "bolditalics" : bold ? "bold" : italics ? "italics" : "normal"

let manifestRequest: Promise<FontManifest> | null = null

export function loadFontManifest(): Promise<FontManifest> {
  manifestRequest ??= fetch(`${BASE_URL}manifest.json`)
    .then((res) => {
      if (!res.ok) throw new Error(`PDF fonts are missing (${res.status}). Run “npm install” to copy them.`)
      return res.json() as Promise<FontManifest>
    })
    .catch((err) => {
      manifestRequest = null
      throw err
    })
  return manifestRequest
}

function covers(ranges: [number, number][], cp: number): boolean {
  let lo = 0
  let hi = ranges.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const [start, end] = ranges[mid]
    if (cp < start) hi = mid - 1
    else if (cp > end) lo = mid + 1
    else return true
  }
  return false
}

// Characters that belong to the emoji before them: zero-width joiner, variation selectors,
// skin tones, the keycap mark and tag characters (subdivision flags).
const JOINER = /^[‍︎️⃣\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]$/u
// Characters shown as emoji by default (😀 ✅ ⭐ 🚀…); ones like © ™ ↔ stay text unless followed by U+FE0F.
const EMOJI_PRESENTATION = /^\p{Emoji_Presentation}$/u
const SPACE = /^\s$/u

export interface FontRun {
  text: string
  font: string
}

/**
 * Picks a font for every character and records which font files the document needs. Characters
 * no bundled font has are kept (they show as empty boxes) and reported, so the export can warn.
 */
export class FontShaper {
  readonly used = new Set<string>()
  readonly missing = new Set<string>()

  constructor(private readonly manifest: FontManifest) {}

  private has(family: FontFamilyKey, cp: number) {
    return covers(this.manifest.families[family].coverage, cp)
  }

  private pick(ch: string, next: string | undefined, base: "sans" | "mono"): FontFamilyKey {
    const cp = ch.codePointAt(0)!
    const symbols: FontFamilyKey[] = base === "mono" ? ["symbolsMono", "symbols"] : ["symbols"]
    const emoji = EMOJI_PRESENTATION.test(ch) || next === "️"
    const order: FontFamilyKey[] = emoji ? ["emoji", base, ...symbols] : [base, ...symbols, "emoji"]
    for (const family of order) if (this.has(family, cp)) return family
    this.missing.add(ch)
    return base
  }

  /** Splits `text` into runs that each use one font. */
  runs(text: string, base: "sans" | "mono" = "sans", style: FontStyleKey = "normal"): FontRun[] {
    const chars = Array.from(text)
    const out: { text: string; family: FontFamilyKey }[] = []
    let prev: FontFamilyKey | null = null
    chars.forEach((ch, i) => {
      let family: FontFamilyKey
      if (SPACE.test(ch)) family = base
      else if (prev === "emoji" && JOINER.test(ch)) family = "emoji"
      else if (ch === "️" || ch === "︎") return // a stray selector draws nothing
      else family = this.pick(ch, chars[i + 1], base)
      const last = out[out.length - 1]
      if (last && last.family === family) last.text += ch
      else out.push({ text: ch, family })
      prev = family
    })
    for (const run of out) this.used.add(`${run.family}:${style}`)
    return out.map((r) => ({ text: r.text, font: FONT[r.family] }))
  }
}

export async function createShaper(): Promise<FontShaper> {
  return new FontShaper(await loadFontManifest())
}

const fileCache = new Map<string, Promise<Uint8Array>>()

function fetchFont(name: string, version: string): Promise<Uint8Array> {
  let request = fileCache.get(name)
  if (!request) {
    request = fetch(`${BASE_URL}${name}?v=${encodeURIComponent(version)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`Couldn't load the font ${name} (${res.status})`)
        return new Uint8Array(await res.arrayBuffer())
      })
      .catch((err) => {
        fileCache.delete(name)
        throw err
      })
    fileCache.set(name, request)
  }
  return request
}

// Text pdfmake lays out by itself (list numbers, page numbers) is set in these.
const ALWAYS = ["sans:normal", "sans:bold", "sans:italics", "mono:normal"]

/** Downloads the font files `shaper` saw used and returns them as a pdfmake font dictionary. */
export async function loadFonts(shaper: FontShaper): Promise<TFontDictionary> {
  const manifest = await loadFontManifest()
  const need = new Set([...ALWAYS, ...shaper.used])
  const dictionary: TFontDictionary = {}
  await Promise.all(
    FAMILIES.map(async (family) => {
      const { files } = manifest.families[family]
      const fileFor = (style: FontStyleKey) =>
        files[style] ?? (style === "bolditalics" ? (files.bold ?? files.normal) : files.normal)!
      const styles = (["normal", "bold", "italics", "bolditalics"] as const).filter((s) => need.has(`${family}:${s}`))
      if (!styles.length) return
      const loaded = new Map<FontStyleKey, Uint8Array>()
      await Promise.all(styles.map(async (s) => loaded.set(s, await fetchFont(fileFor(s), manifest.version))))
      // Styles nobody asked for borrow a loaded one, so stray text never stops the export.
      const any = loaded.get("normal") ?? loaded.values().next().value!
      dictionary[FONT[family]] = {
        normal: loaded.get("normal") ?? any,
        bold: loaded.get("bold") ?? any,
        italics: loaded.get("italics") ?? loaded.get("normal") ?? any,
        bolditalics: loaded.get("bolditalics") ?? loaded.get("bold") ?? any,
      } as TFontDictionary[string]
    }),
  )
  return dictionary
}
