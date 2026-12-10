// Copies the fonts the PDF export embeds into public/pdf-fonts, with a manifest recording which
// characters each family covers, so the browser fetches a fallback font only when a note needs it.
// Runs after `npm install` and before `dev`/`build`; skips the copy when already current.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const root = (pkg) => path.dirname(require.resolve(`${pkg}/package.json`))
const versionOf = (pkg) => JSON.parse(readFileSync(path.join(root(pkg), "package.json"), "utf8")).version

const GEIST = "@expo-google-fonts/geist"
const MONO = "@expo-google-fonts/jetbrains-mono"
const EMOJI = "@expo-google-fonts/noto-emoji"
const DEJAVU = "dejavu-fonts-ttf"

// family → style → [package, file in package, name served]
const FAMILIES = {
  // The app's own typefaces.
  sans: {
    normal: [GEIST, "400Regular/Geist_400Regular.ttf", "Geist-Regular.ttf"],
    bold: [GEIST, "600SemiBold/Geist_600SemiBold.ttf", "Geist-SemiBold.ttf"],
    italics: [GEIST, "400Regular_Italic/Geist_400Regular_Italic.ttf", "Geist-Italic.ttf"],
    bolditalics: [GEIST, "600SemiBold_Italic/Geist_600SemiBold_Italic.ttf", "Geist-SemiBoldItalic.ttf"],
  },
  mono: {
    normal: [MONO, "400Regular/JetBrainsMono_400Regular.ttf", "JetBrainsMono-Regular.ttf"],
    bold: [MONO, "700Bold/JetBrainsMono_700Bold.ttf", "JetBrainsMono-Bold.ttf"],
    italics: [MONO, "400Regular_Italic/JetBrainsMono_400Regular_Italic.ttf", "JetBrainsMono-Italic.ttf"],
    bolditalics: [MONO, "700Bold_Italic/JetBrainsMono_700Bold_Italic.ttf", "JetBrainsMono-BoldItalic.ttf"],
  },
  // Fallbacks for characters the app fonts lack: Greek, arrows, maths, box drawing, ✓ ★ ☐…
  symbols: {
    normal: [DEJAVU, "ttf/DejaVuSans.ttf", "DejaVuSans.ttf"],
    bold: [DEJAVU, "ttf/DejaVuSans-Bold.ttf", "DejaVuSans-Bold.ttf"],
    italics: [DEJAVU, "ttf/DejaVuSans-Oblique.ttf", "DejaVuSans-Oblique.ttf"],
    bolditalics: [DEJAVU, "ttf/DejaVuSans-BoldOblique.ttf", "DejaVuSans-BoldOblique.ttf"],
  },
  symbolsMono: {
    normal: [DEJAVU, "ttf/DejaVuSansMono.ttf", "DejaVuSansMono.ttf"],
    bold: [DEJAVU, "ttf/DejaVuSansMono-Bold.ttf", "DejaVuSansMono-Bold.ttf"],
    italics: [DEJAVU, "ttf/DejaVuSansMono-Oblique.ttf", "DejaVuSansMono-Oblique.ttf"],
    bolditalics: [DEJAVU, "ttf/DejaVuSansMono-BoldOblique.ttf", "DejaVuSansMono-BoldOblique.ttf"],
  },
  // Monochrome emoji: PDF text can't carry colour emoji.
  emoji: {
    normal: [EMOJI, "400Regular/NotoEmoji_400Regular.ttf", "NotoEmoji-Regular.ttf"],
    bold: [EMOJI, "600SemiBold/NotoEmoji_600SemiBold.ttf", "NotoEmoji-SemiBold.ttf"],
  },
}

const LICENSES = [
  [GEIST, "LICENSE_FONT", "Geist-OFL.txt"],
  [MONO, "LICENSE_FONT", "JetBrainsMono-OFL.txt"],
  [EMOJI, "LICENSE_FONT", "NotoEmoji-OFL.txt"],
  [DEJAVU, "LICENSE", "DejaVu-LICENSE.txt"],
]

const target = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "pdf-fonts")
const stampFile = path.join(target, ".version")
const stamp = [GEIST, MONO, EMOJI, DEJAVU].map((p) => `${p}@${versionOf(p)}`).join(" ") + " manifest@1"

if (existsSync(stampFile) && readFileSync(stampFile, "utf8") === stamp) process.exit(0)

/** Code points a TrueType font maps to a glyph, read from its cmap table (formats 4 and 12). */
function coveredCodePoints(buf) {
  const tables = buf.readUInt16BE(4)
  let cmap = -1
  for (let i = 0; i < tables; i++) {
    const rec = 12 + i * 16
    if (buf.toString("latin1", rec, rec + 4) === "cmap") cmap = buf.readUInt32BE(rec + 8)
  }
  if (cmap < 0) throw new Error("Font has no cmap table")
  const subtables = []
  for (let i = 0, n = buf.readUInt16BE(cmap + 2); i < n; i++) {
    const rec = cmap + 4 + i * 8
    const offset = cmap + buf.readUInt32BE(rec + 4)
    subtables.push({ platform: buf.readUInt16BE(rec), encoding: buf.readUInt16BE(rec + 2), offset, format: buf.readUInt16BE(offset) })
  }
  const pick = (format, test) => subtables.find((s) => s.format === format && test(s))
  const unicode = (s) => s.platform === 0 || (s.platform === 3 && (s.encoding === 1 || s.encoding === 10))
  const points = new Set()
  const full = pick(12, unicode)
  if (full) {
    const groups = buf.readUInt32BE(full.offset + 12)
    for (let g = 0; g < groups; g++) {
      const at = full.offset + 16 + g * 12
      const start = buf.readUInt32BE(at)
      const end = buf.readUInt32BE(at + 4)
      const glyph = buf.readUInt32BE(at + 8)
      for (let c = start; c <= end; c++) if (glyph + (c - start) !== 0) points.add(c)
    }
    return points
  }
  const bmp = pick(4, unicode)
  if (!bmp) throw new Error("Font has no Unicode cmap")
  const segs = buf.readUInt16BE(bmp.offset + 6) / 2
  const ends = bmp.offset + 14
  const starts = ends + segs * 2 + 2
  const deltas = starts + segs * 2
  const rangeOffsets = deltas + segs * 2
  for (let s = 0; s < segs; s++) {
    const start = buf.readUInt16BE(starts + s * 2)
    const end = buf.readUInt16BE(ends + s * 2)
    const delta = buf.readInt16BE(deltas + s * 2)
    const rangeOffset = buf.readUInt16BE(rangeOffsets + s * 2)
    for (let c = start; c <= end && c !== 0xffff; c++) {
      let glyph
      if (rangeOffset === 0) glyph = (c + delta) & 0xffff
      else {
        const at = rangeOffsets + s * 2 + rangeOffset + (c - start) * 2
        glyph = buf.readUInt16BE(at)
        if (glyph !== 0) glyph = (glyph + delta) & 0xffff
      }
      if (glyph !== 0) points.add(c)
    }
  }
  return points
}

/** Sorted, merged [first, last] code point ranges. */
function toRanges(points) {
  const sorted = [...points].sort((a, b) => a - b)
  const ranges = []
  for (const c of sorted) {
    const last = ranges[ranges.length - 1]
    if (last && c === last[1] + 1) last[1] = c
    else ranges.push([c, c])
  }
  return ranges
}

rmSync(target, { recursive: true, force: true })
mkdirSync(path.join(target, "licenses"), { recursive: true })

const manifest = { families: {} }
for (const [family, styles] of Object.entries(FAMILIES)) {
  const files = {}
  for (const [style, [pkg, file, name]] of Object.entries(styles)) {
    copyFileSync(path.join(root(pkg), file), path.join(target, name))
    files[style] = name
  }
  // Styles of a family cover the same characters; the regular one speaks for all.
  const regular = readFileSync(path.join(target, files.normal))
  manifest.families[family] = { files, coverage: toRanges(coveredCodePoints(regular)) }
}
for (const [pkg, file, name] of LICENSES) copyFileSync(path.join(root(pkg), file), path.join(target, "licenses", name))

manifest.version = stamp
writeFileSync(path.join(target, "manifest.json"), JSON.stringify(manifest))
writeFileSync(stampFile, stamp)
console.log("Copied PDF export fonts to public/pdf-fonts")
