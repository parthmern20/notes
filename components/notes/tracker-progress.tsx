"use client"

import { motion } from "motion/react"
import { progressPercent } from "@/lib/tracker"
import type { ChecklistProgress } from "@/lib/types"
import { cn } from "@/lib/utils"

const heights = { xs: "h-1", sm: "h-1.5", md: "h-2", lg: "h-3.5" } as const

/** Topic progress as a bar. It fills in green once every topic is done. */
export function TrackerBar({
  progress,
  size = "md",
  label = "Topics completed",
  className,
}: {
  progress: ChecklistProgress
  size?: keyof typeof heights
  label?: string
  className?: string
}) {
  const percent = progressPercent(progress)
  const complete = progress.total > 0 && progress.done >= progress.total
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={`${progress.done} of ${progress.total} topics (${percent}%)`}
      className={cn("w-full overflow-hidden rounded-full bg-[var(--meter-track)]", heights[size], className)}
    >
      <motion.div
        className={cn(
          "h-full rounded-full",
          complete ? "bg-success" : "bg-[linear-gradient(90deg,var(--chart-accent),color-mix(in_oklab,var(--chart-accent)_70%,var(--accent-2)))]",
        )}
        initial={{ width: "0%" }}
        animate={{ width: `${percent ? Math.max(percent, 2) : 0}%` }}
        transition={{ type: "spring", stiffness: 110, damping: 22 }}
      />
    </div>
  )
}

/** "45%" — or "Done" once complete — in the text colours, beside a bar. */
export function TrackerPercent({ progress, className }: { progress: ChecklistProgress; className?: string }) {
  const percent = progressPercent(progress)
  const complete = progress.total > 0 && progress.done >= progress.total
  return (
    <span className={cn("shrink-0 font-semibold tabular-nums", complete ? "text-success-ink" : "text-fg", className)}>
      {complete ? "Done" : `${percent}%`}
    </span>
  )
}
