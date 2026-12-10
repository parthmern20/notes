// Syntax colours for code in PDF exports: the same highlighter as the reader, in a light,
// print-friendly palette (the reader's code blocks are dark).
import { lowlight } from "@/components/editor/blocks"

export interface CodeRun {
  text: string
  color?: string
  background?: string
  bold?: boolean
  italics?: boolean
}

type Style = Omit<CodeRun, "text">

const THEME: [string[], Style][] = [
  [["hljs-comment", "hljs-quote"], { color: "#6e7781", italics: true }],
  [["hljs-keyword", "hljs-selector-tag", "hljs-doctag", "hljs-template-tag"], { color: "#7c3aed" }],
  [["hljs-literal", "hljs-number"], { color: "#b45309" }],
  [["hljs-string", "hljs-regexp", "hljs-template-variable"], { color: "#0f7a45" }],
  [["hljs-type", "hljs-built_in", "class_"], { color: "#9a5b00" }],
  [["hljs-title", "hljs-section"], { color: "#1d5fc4" }],
  [["hljs-attr", "hljs-attribute", "hljs-property", "hljs-selector-attr", "hljs-selector-class", "hljs-selector-id"], { color: "#0f766e" }],
  [["hljs-tag", "hljs-name", "hljs-selector-pseudo"], { color: "#be185d" }],
  [["hljs-meta", "hljs-symbol", "hljs-bullet", "hljs-link"], { color: "#0369a1" }],
  [["hljs-operator", "hljs-punctuation"], { color: "#57606a" }],
  [["hljs-addition"], { color: "#116329", background: "#dafbe1" }],
  [["hljs-deletion"], { color: "#82071e", background: "#ffebe9" }],
  [["hljs-emphasis"], { italics: true }],
  [["hljs-strong"], { bold: true }],
]

function styleOf(classes: string[]): Style {
  // `hljs-title class_` is a class name: the type colour wins over the title colour.
  for (const [names, style] of THEME) if (names.some((n) => classes.includes(n))) return style
  return {}
}

interface HastNode {
  type: string
  value?: string
  properties?: { className?: string[] | string }
  children?: HastNode[]
}

const TAB = "    "

/** Highlighted code as lines of coloured runs. */
export function highlightLines(code: string, language: string): CodeRun[][] {
  let lines: CodeRun[][] = [[]]
  const push = (text: string, style: Style) => {
    text.split("\n").forEach((part, i) => {
      if (i > 0) lines.push([])
      if (part) lines[lines.length - 1].push({ text: part.replace(/\t/g, TAB), ...style })
    })
  }
  const visit = (node: HastNode, inherited: Style) => {
    if (node.type === "text") return push(node.value ?? "", inherited)
    let style = inherited
    if (node.type === "element") {
      const cls = node.properties?.className
      style = { ...inherited, ...styleOf(Array.isArray(cls) ? cls : cls ? [cls] : []) }
    }
    for (const child of node.children ?? []) visit(child, style)
  }
  if (language && language !== "plaintext" && lowlight.registered(language)) {
    try {
      visit(lowlight.highlight(language, code) as unknown as HastNode, {})
      return lines
    } catch {
      lines = [[]] // fall back to plain text
    }
  }
  push(code, {})
  return lines
}
