import { motion, useReducedMotion } from "motion/react"
import { Check, CheckCircle2, Circle, Copy, Info, TriangleAlert, type LucideIcon } from "lucide-react"
import { Fragment, useEffect, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { useAssistant } from "@/features/assistant/assistant-context"
import { RevealText } from "@/features/assistant/reveal-text"
import type { AnswerBlock, AnswerItem } from "@/features/assistant/types"
import { EASE_OUT } from "@/lib/ease"
import { cn } from "@/lib/utils"

/** A model answer's blocks, each drawn the way its kind of information reads best. */
export function AnswerContent({ blocks, animate }: { blocks: AnswerBlock[]; animate: boolean }) {
  const reduced = useReducedMotion()
  return (
    <div className="flex flex-col gap-3 text-sm leading-relaxed">
      {blocks.map((block, i) => (
        <motion.div
          key={i}
          className="min-w-0"
          initial={animate && !reduced ? { opacity: 0, y: 6 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: EASE_OUT, delay: Math.min(i, 8) * 0.08 }}
        >
          <Block block={block} animate={animate} />
        </motion.div>
      ))}
    </div>
  )
}

function Block({ block, animate }: { block: AnswerBlock; animate: boolean }) {
  const items = block.items ?? []
  switch (block.type) {
    case "heading":
      return <h3 className="pt-1 text-[15px] font-semibold">{block.text}</h3>
    case "list":
      return (
        <Titled title={block.title}>
          <List items={items} ordered={!!block.ordered} />
        </Titled>
      )
    case "facts":
      return (
        <Panel title={block.title}>
          <dl className="grid grid-cols-[minmax(5.5rem,auto)_1fr] gap-x-4 gap-y-1.5 px-3 py-2.5">
            {items.map((item, i) => (
              <Fragment key={i}>
                <dt className="text-muted-foreground">{item.label}</dt>
                <dd className="min-w-0 font-medium break-words">
                  <Rich text={item.text} />
                  <Meta item={item} />
                </dd>
              </Fragment>
            ))}
          </dl>
        </Panel>
      )
    case "stats":
      return (
        <Titled title={block.title}>
          <dl className="flex flex-wrap gap-2">
            {items.map((item, i) => (
              <div key={i} className="flex min-w-24 flex-col-reverse justify-end rounded-xl border bg-card px-3 py-2 shadow-xs">
                <dt className="text-xs text-muted-foreground">
                  {item.label}
                  <Meta item={item} />
                </dt>
                <dd className="text-lg font-semibold tabular-nums">
                  <Rich text={item.text} />
                </dd>
              </div>
            ))}
          </dl>
        </Titled>
      )
    case "table":
      return <Table block={block} />
    case "timeline":
      return (
        <Titled title={block.title}>
          <ol className="ms-1.5 flex flex-col gap-2.5 border-s ps-4">
            {items.map((item, i) => (
              <li key={i} className="relative">
                <span aria-hidden="true" className="absolute -start-[1.28rem] top-1.5 size-2 rounded-full bg-primary ring-4 ring-background" />
                {item.label && <span className="me-2 font-medium tabular-nums">{item.label}</span>}
                <Rich text={item.text} />
                <Meta item={item} />
              </li>
            ))}
          </ol>
        </Titled>
      )
    case "tasks":
      return (
        <Panel title={block.title}>
          <ul className="divide-y">
            {items.map((item, i) => (
              <li key={i} className="flex gap-2.5 px-3 py-2">
                <Circle aria-hidden="true" className="mt-1 size-3.5 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 break-words">
                  <Rich text={item.text} />
                  {(item.label || item.meta) && (
                    <span className="block text-xs text-muted-foreground">{[item.label, item.meta].filter(Boolean).join(" · ")}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )
    case "quote":
      return (
        <figure className="border-s-2 border-primary/40 ps-3">
          {block.title && <p className="text-xs font-medium">{block.title}</p>}
          <blockquote className="break-words whitespace-pre-wrap text-muted-foreground italic">
            <Rich text={block.text} />
          </blockquote>
          {block.label && <figcaption className="mt-0.5 text-xs font-medium">{block.label}</figcaption>}
        </figure>
      )
    case "note":
      return <Note block={block} />
    default:
      // Text, or a type a newer server added.
      return (
        <div className="break-words whitespace-pre-wrap">
          {block.title && <p className="font-medium">{block.title}</p>}
          {block.text && <Rich text={block.text} animate={animate} />}
          {!block.text && items.length > 0 && <List items={items} ordered={false} />}
        </div>
      )
  }
}

function List({ items, ordered }: { items: AnswerItem[]; ordered: boolean }) {
  const Tag = ordered ? "ol" : "ul"
  return (
    <Tag className={cn("flex flex-col gap-1 ps-5 marker:text-muted-foreground", ordered ? "list-decimal" : "list-disc")}>
      {items.map((item, i) => (
        <li key={i} className="ps-0.5 break-words">
          {item.label && <span className="font-medium">{item.label}: </span>}
          <Rich text={item.text} />
          <Meta item={item} />
        </li>
      ))}
    </Tag>
  )
}

function Table({ block }: { block: AnswerBlock }) {
  const { t } = useTranslation()
  const columns = block.columns ?? []
  return (
    <Panel title={block.title}>
      {/* Focusable, so a wide table can be scrolled with the keyboard. */}
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={block.title || t("assistant.table")}>
        <table className="w-full text-start">
          {columns.length > 0 && (
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                {columns.map((c, i) => (
                  <th key={i} scope="col" className="px-3 py-2 text-start font-medium whitespace-nowrap">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody className="divide-y">
            {(block.rows ?? []).map((row, i) => (
              <tr key={i} className="hover:bg-muted/30">
                {row.map((cell, j) => (
                  <td key={j} className={cn("max-w-72 px-3 py-2 align-top break-words tabular-nums", j === 0 && "font-medium")}>
                    {cell ? <Rich text={cell} /> : <span className="text-muted-foreground">–</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}

const NOTE: Record<"info" | "success" | "warning", { icon: LucideIcon; className: string }> = {
  info: { icon: Info, className: "border-primary/25 bg-primary/5 [&>svg]:text-primary" },
  success: { icon: CheckCircle2, className: "border-success/30 bg-success/5 [&>svg]:text-success" },
  warning: { icon: TriangleAlert, className: "border-caution/40 bg-caution-soft text-caution" },
}

function Note({ block }: { block: AnswerBlock }) {
  const { icon: Icon, className } = NOTE[block.tone ?? "info"] ?? NOTE.info
  return (
    <div role="note" className={cn("flex gap-2.5 rounded-[6px] border px-3 py-2.5", className)}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 break-words whitespace-pre-wrap">
        {block.title && <p className="font-medium">{block.title}</p>}
        <Rich text={block.text} />
      </div>
    </div>
  )
}

function Panel({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
      {title && <p className="border-b px-3 py-2 font-medium">{title}</p>}
      {children}
    </div>
  )
}

function Titled({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      {title && <p className="font-medium">{title}</p>}
      {children}
    </div>
  )
}

function Meta({ item }: { item: AnswerItem }) {
  return item.meta ? <span className="ms-1.5 text-xs font-normal text-muted-foreground">{item.meta}</span> : null
}

/**
 * Text with **bold**, and appointment ids (APT-####) that open the appointment when it is
 * loaded. Built as React nodes: nothing from the model is ever used as HTML.
 */
function Rich({ text, animate = false }: { text: string; animate?: boolean }) {
  const { data, openAppointment } = useAssistant()
  const parts = text.split(/(\*\*[^*]+?\*\*|\bAPT-\d{4,}\b)/)
  return (
    <>
      {parts.map((part, i) => {
        if (!part) return null
        if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
          return (
            <strong key={i} className="font-semibold">
              {part.slice(2, -2)}
            </strong>
          )
        }
        if (/^APT-\d+$/.test(part) && data.appointments.some((a) => a.id === part)) {
          return (
            <button
              key={i}
              type="button"
              onClick={() => openAppointment(part)}
              className="rounded-sm font-mono text-[0.9em] text-primary underline-offset-2 hover:underline focus-visible:outline-2"
            >
              {part}
            </button>
          )
        }
        return <RevealText key={i} text={part} animate={animate} />
      })}
    </>
  )
}

/** The answer as text, for the clipboard (tables paste into a spreadsheet). */
function asText(blocks: AnswerBlock[]): string {
  return blocks
    .map((b) => {
      const lines = [b.title ?? ""]
      if (b.type === "table") lines.push(...[b.columns ?? [], ...(b.rows ?? [])].filter((r) => r.length).map((r) => r.join("\t")))
      else if (b.items?.length)
        lines.push(
          ...b.items.map((x, i) => `${b.ordered ? `${i + 1}.` : "-"} ${x.label ? `${x.label}: ` : ""}${x.text}${x.meta ? ` (${x.meta})` : ""}`),
        )
      else lines.push(b.label ? `${b.label}: ${b.text}` : b.text)
      return lines.filter(Boolean).join("\n")
    })
    .join("\n\n")
    .replaceAll("**", "")
}

export function CopyAnswer({ blocks }: { blocks: AnswerBlock[] }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(asText(blocks))
      setCopied(true)
    } catch {
      // Clipboard blocked by the browser: nothing was copied, so the icon stays as it is.
    }
  }
  const label = t(copied ? "assistant.copied" : "assistant.copy")
  return (
    <Button variant="ghost" size="icon-xs" onClick={() => void copy()} aria-label={label} title={label}>
      {copied ? <Check /> : <Copy />}
    </Button>
  )
}
