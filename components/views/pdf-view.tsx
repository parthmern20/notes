"use client"

import { useRef } from "react"
import { toast } from "sonner"
import { mutate } from "swr"
import { api, errorMessage, PDF_KEY, usePdf } from "@/lib/client/api"
import { checkPdfFile, clearCachedPdf, isUploadingPdf, uploadPdf, usePdfUpload } from "@/lib/client/pdf"
import { PdfReader } from "@/components/pdf/pdf-reader"
import { PdfDropOverlay, PdfDropzone, PdfUploadStatus, useWindowFileDrop } from "@/components/pdf/pdf-upload"
import { useConfirm } from "@/components/ui/confirm"
import { Skeleton } from "@/components/ui/primitives"
import { ErrorState } from "@/components/ui/states"

export function PdfView() {
  const { data: pdf, error, mutate: refresh } = usePdf()
  const upload = usePdfUpload()
  const confirm = useConfirm()
  const inputRef = useRef<HTMLInputElement>(null)

  const start = async (file: File) => {
    if (isUploadingPdf()) {
      toast("An upload is already in progress", { description: "Wait for it to finish, or cancel it first." })
      return
    }
    // Check before asking to replace, so a too-large or non-PDF file never gets that far.
    const problem = await checkPdfFile(file)
    if (problem) {
      toast.error("Can't upload this file", { description: problem })
      return
    }
    if (pdf) {
      const ok = await confirm({
        title: "Replace the current PDF?",
        description: (
          <>
            “{pdf.name}” will be replaced by “{file.name}”. You can keep reading it until the new one has finished uploading.
          </>
        ),
        confirmLabel: "Replace PDF",
      })
      if (!ok) return
    }
    const saved = await uploadPdf(file)
    if (saved) toast.success("PDF uploaded", { description: saved.name })
  }

  const browse = () => inputRef.current?.click()

  const remove = async () => {
    if (!pdf) return
    const ok = await confirm({
      title: "Remove this PDF?",
      description: <>“{pdf.name}” will be deleted from the app and from this device. This can&apos;t be undone.</>,
      confirmLabel: "Remove PDF",
      tone: "danger",
    })
    if (!ok) return
    try {
      await api.deletePdf()
      await clearCachedPdf()
      await mutate(PDF_KEY, null, { revalidate: false })
      toast.success("PDF removed")
    } catch (err) {
      toast.error("Couldn't remove the PDF", { description: errorMessage(err) })
    }
  }

  // Stays on during an upload: an unhandled drop would make the browser open the file and leave the app.
  const dragging = useWindowFileDrop((file) => void start(file))

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept="application/pdf,.pdf"
      className="hidden"
      onChange={(e) => {
        const file = e.target.files?.[0]
        e.target.value = "" // so choosing the same file again still fires
        if (file) void start(file)
      }}
    />
  )

  if (error && pdf === undefined) return <ErrorState error={error} onRetry={() => refresh()} title="Couldn't load the PDF reader" />

  if (pdf === undefined) {
    return (
      <div className="flex h-[calc(100dvh-7rem)] flex-col gap-4 lg:h-[calc(100dvh-8rem)]">
        <Skeleton className="h-14 rounded-2xl" />
        <Skeleton className="flex-1 rounded-2xl" />
      </div>
    )
  }

  if (!pdf) {
    return (
      <div className="grid gap-4">
        {fileInput}
        <PdfUploadStatus state={upload} onRetry={browse} />
        <PdfDropzone dragging={dragging} onBrowse={browse} />
      </div>
    )
  }

  return (
    // Fills the viewport under the top bar (4rem) and the page padding (1.5rem, or 2rem on large screens).
    <div className="flex h-[calc(100dvh-7rem)] min-h-[420px] flex-col gap-3 lg:h-[calc(100dvh-8rem)]">
      {fileInput}
      <PdfUploadStatus state={upload} onRetry={browse} className="shrink-0" />
      <div className="min-h-0 flex-1">
        <PdfReader
          key={pdf.id}
          pdf={pdf}
          onReplace={browse}
          onRemove={remove}
          onGone={() => {
            toast("The PDF was replaced or removed", { description: "Showing the latest version." })
            void refresh()
          }}
        />
      </div>
      <PdfDropOverlay dragging={dragging} replacing={pdf.name} />
    </div>
  )
}
