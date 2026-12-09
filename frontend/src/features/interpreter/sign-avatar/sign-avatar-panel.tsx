import { RotateCcw, RotateCw } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import type { Turn } from "../use-interpreter"
import { SignAvatar } from "./engine"
import { HAS_SIGNS, planSentence, type Planned } from "./signs"

/** Michelle, from the three.js examples (an Adobe Mixamo character): served from public/, loaded on demand. */
const AVATAR_URL = "/avatars/michelle.glb"

/**
 * For a deaf patient: a 3D person who signs the doctor's latest sentence in Indian Sign Language,
 * with the sentence underneath and the word being signed marked. Signing is the message itself,
 * so it moves even when the device asks for reduced motion.
 */
export function SignAvatarPanel({ turns, className }: { turns: Turn[]; className?: string }) {
  const { t } = useTranslation()
  const host = useRef<HTMLDivElement>(null)
  const avatar = useRef<SignAvatar | null>(null)
  const [load, setLoad] = useState<"loading" | "ready" | "error">("loading")
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const el = host.current
    if (!el) return
    let a: SignAvatar
    try {
      a = new SignAvatar(el, AVATAR_URL)
    } catch {
      // No WebGL on this device.
      queueMicrotask(() => setLoad("error"))
      return
    }
    avatar.current = a
    a.ready.then(
      () => setLoad("ready"),
      () => setLoad("error"),
    )
    return () => {
      a.dispose()
      avatar.current = null
    }
  }, [attempt])

  // The newest sentence for the patient, once it is in English (what the signs are made from).
  const latest = turns.findLast((turn) => turn.forDeaf)
  const text = latest && latest.status !== "translating" && latest.status !== "failed" ? latest.translation : null
  const key = latest && text ? `${latest.id}:${text}` : null

  const [plan, setPlan] = useState<Planned[]>([])
  const [at, setAt] = useState<number | null>(null)
  const sign = useCallback((sentence: string) => {
    const words = planSentence(sentence)
    setPlan(words)
    setAt(null)
    const items = words.flatMap((w, index) => (w.signs ?? []).map((s) => ({ sign: s, index })))
    if (items.length === 0) return
    void avatar.current?.play(items, setAt).then(() => setAt(null))
  }, [])

  // Signs each new sentence once. One already there when the panel opens isn't signed by itself:
  // "Sign again" does that.
  const signed = useRef(key)
  useEffect(() => {
    if (load !== "ready" || !key || !text || signed.current === key) return
    signed.current = key
    sign(text)
  }, [key, load, sign, text])

  const unsigned = plan.filter((w) => !w.signs).map((w) => w.word)

  return (
    <aside aria-label={t("interpreter.avatar.title")} className={cn("flex min-h-0 flex-col overflow-hidden rounded-xl bg-muted/50", className)}>
      <div className="flex items-center gap-2 px-4 pt-3 text-xs text-muted-foreground">
        <span className="font-medium">{t("interpreter.avatar.title")}</span>
        {/* The backup translator has changed clinical facts before: the doctor checks it. */}
        {latest?.engine === "sarvam" && (
          <Badge variant="outline" className="h-4 border-caution/40 bg-caution-soft px-1 text-[10px] text-caution" title={t("interpreter.basicHint")}>
            {t("interpreter.basic")}
          </Badge>
        )}
        <Button
          variant="ghost"
          size="xs"
          className="ms-auto -me-1.5 text-muted-foreground"
          onClick={() => text && sign(text)}
          disabled={!text || load !== "ready"}
        >
          <RotateCcw />
          {t("interpreter.avatar.again")}
        </Button>
      </div>

      <div className="relative min-h-0 flex-1">
        <div ref={host} className="absolute inset-0" aria-hidden="true" />
        {load === "loading" && (
          <div className="absolute inset-0 flex items-center justify-center" role="status">
            <Skeleton className="h-4/5 w-2/5 rounded-full" />
            <span className="sr-only">{t("interpreter.avatar.loading")}</span>
          </div>
        )}
        {load === "error" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground">
            {t("interpreter.avatar.loadError")}
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                setLoad("loading")
                setAttempt((n) => n + 1)
              }}
            >
              <RotateCw />
              {t("interpreter.retry")}
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5 px-4 pt-1 pb-3">
        <p className="min-h-5 text-sm leading-relaxed" aria-live="polite">
          {plan.length > 0 ? (
            plan.map((w, i) => (
              <span key={i}>
                <span
                  className={cn(
                    "rounded px-0.5 transition-colors",
                    i === at && "bg-primary text-primary-foreground",
                    // Struck through when other words can be signed but this one can't (the note below says so).
                    !w.signs && HAS_SIGNS && "text-muted-foreground line-through decoration-muted-foreground/50",
                  )}
                >
                  {w.word}
                </span>{" "}
              </span>
            ))
          ) : (
            <span className="text-muted-foreground">{t("interpreter.avatar.waiting")}</span>
          )}
        </p>
        {/* Never a made-up sign: what can't be signed is said plainly. */}
        {!HAS_SIGNS ? (
          <p role="note" className="text-xs text-caution">
            {t("interpreter.avatar.noSigns")}
          </p>
        ) : (
          unsigned.length > 0 && (
            <p role="note" className="text-xs text-caution">
              {t("interpreter.avatar.cantSign", { words: unsigned.join(", ") })}
            </p>
          )
        )}
      </div>
    </aside>
  )
}
