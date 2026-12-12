import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/**
 * Shows a PDF's pages, one under the other, at the width of the box (Mozilla's pdf.js, loaded only
 * when a PDF is first shown). Works the same in every browser, phones included, where a PDF in an
 * iframe would only offer a download. Give it a new `data` to show another PDF; key it to start over.
 */
export function PdfViewer({ data, label, className }: { data: Blob; label: string; className?: string }) {
  const { t } = useTranslation()
  const pages = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<"loading" | "ready" | "error">("loading")

  useEffect(() => {
    const host = pages.current
    if (!host) return
    let cancelled = false
    let destroy: (() => void) | null = null

    void (async () => {
      const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")])
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await data.arrayBuffer()) }).promise
      destroy = () => void doc.destroy()
      if (cancelled) return destroy()
      host.replaceChildren()
      const width = host.clientWidth
      const ratio = window.devicePixelRatio || 1
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n)
        if (cancelled) return
        const viewport = page.getViewport({ scale: (width / page.getViewport({ scale: 1 }).width) * ratio })
        const canvas = document.createElement("canvas")
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        canvas.className = "block w-full rounded-sm bg-white shadow-sm ring-1 ring-border"
        canvas.setAttribute("role", "img")
        canvas.setAttribute("aria-label", t("pdfViewer.page", { label, page: n, pages: doc.numPages }))
        await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise
        if (cancelled) return
        host.append(canvas)  // drawn first, so a page never shows blank
        if (n === 1) setState("ready")
      }
    })().catch(() => !cancelled && setState("error"))

    return () => {
      cancelled = true
      destroy?.()
    }
  }, [data, label, t])

  return (
    <div className={cn("overflow-y-auto rounded-md bg-muted/60 p-3", className)}>
      {state === "loading" && <Skeleton className="aspect-[1/1.414] w-full" />}
      {state === "error" && <p className="py-8 text-center text-sm text-muted-foreground">{t("pdfViewer.error")}</p>}
      {/* Never hidden: its width sets the pages' size. */}
      <div ref={pages} className="flex flex-col gap-3" />
    </div>
  )
}
