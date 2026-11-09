// Copies the PDF.js runtime files the reader loads at run time (worker, renderer worker, fonts,
// character maps, image decoders, annotation icons) into public/pdfjs, so the app serves them
// itself. Runs after `npm install` and before `dev`/`build`; skips the copy when already current.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

const require = createRequire(import.meta.url)
const source = path.dirname(require.resolve("pdfjs-dist/package.json"))
const { version } = JSON.parse(readFileSync(path.join(source, "package.json"), "utf8"))
const target = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "pdfjs")
const stamp = path.join(target, ".version")

if (existsSync(stamp) && readFileSync(stamp, "utf8") === version) process.exit(0)

rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
for (const file of ["build/pdf.worker.min.mjs", "build/pdf.renderer.min.mjs"]) {
  cpSync(path.join(source, file), path.join(target, path.basename(file)))
}
for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs", "web/images"]) {
  cpSync(path.join(source, dir), path.join(target, path.basename(dir)), { recursive: true })
}
writeFileSync(stamp, version)
console.log(`Copied PDF.js ${version} runtime files to public/pdfjs`)
