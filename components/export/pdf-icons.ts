// Lucide icons as SVG markup, for drawing them into PDFs.
import { createElement } from "react"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"
import type { LucideIcon } from "lucide-react"

const cache = new Map<string, string>()

export function iconSvg(Icon: LucideIcon, color: string, strokeWidth = 2): string {
  const key = `${Icon.displayName ?? Icon.name}|${color}|${strokeWidth}`
  let svg = cache.get(key)
  if (!svg) {
    const host = document.createElement("div")
    const root = createRoot(host)
    flushSync(() => root.render(createElement(Icon, { color, size: 24, strokeWidth })))
    svg = host.innerHTML
    root.unmount()
    cache.set(key, svg)
  }
  return svg
}
