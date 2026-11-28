import { AnimatePresence, motion, useAnimationFrame, useMotionValue } from "motion/react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { LiveOrb } from "@/features/interpreter/live-orb"
import { cn } from "@/lib/utils"

const STEP_MS = 2600

/**
 * Shown while Samvad Assistant drafts (and translates) a report: the Samvad orb in its
 * thinking state, a gently breathing glow, the step it is on, and report sections that
 * shimmer into place. Purely decorative; the real progress is the request finishing.
 */
export function ReportLoader({ language, compact = false }: { language?: string | null; compact?: boolean }) {
  const { t } = useTranslation()
  const steps = [
    t("report.loader.read"),
    t("report.loader.write"),
    t("report.loader.check"),
    ...(language ? [t("report.loader.translate", { language })] : []),
  ]
  const [step, setStep] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => setStep((s) => (s + 1) % steps.length), STEP_MS)
    return () => window.clearInterval(id)
  }, [steps.length])

  // A slow, smooth swell for the orb (it reacts to "voice" level like when Samvad speaks).
  const level = useMotionValue(0.2)
  useAnimationFrame((time) => level.set(0.25 + 0.2 * Math.sin(time / 650) + 0.1 * Math.sin(time / 230)))

  return (
    <div role="status" aria-live="polite" className={cn("flex flex-col items-center gap-5 text-center", compact ? "py-2" : "py-8")}>
      <div className={cn("relative", compact ? "size-20" : "size-32")}>
        <motion.div
          aria-hidden="true"
          className="absolute -inset-6 rounded-full bg-primary/25 blur-2xl"
          animate={{ scale: [0.85, 1.1, 0.85], opacity: [0.45, 0.9, 0.45] }}
          transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
        />
        <LiveOrb level={level} state="thinking" className="relative size-full" />
      </div>

      <div className="flex flex-col items-center gap-1">
        <p className="text-sm font-medium">{t("report.loader.title")}</p>
        <div className="relative h-5 w-72 overflow-hidden">
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={step}
              className="absolute inset-x-0 text-xs text-muted-foreground"
              initial={{ opacity: 0, y: 8, filter: "blur(4px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -8, filter: "blur(4px)" }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            >
              {steps[step]}
            </motion.p>
          </AnimatePresence>
        </div>
      </div>

      {!compact && (
        <div aria-hidden="true" className="grid w-full max-w-2xl gap-3 sm:grid-cols-2">
          {Array.from({ length: 6 }, (_, i) => (
            <motion.div
              key={i}
              className="flex flex-col gap-2 rounded-md border bg-background/60 p-3"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.12 * i, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            >
              <Shimmer className="h-2.5 w-1/3" delay={i * 0.15} />
              <Shimmer className="h-2 w-full" delay={i * 0.15 + 0.1} />
              <Shimmer className="h-2 w-4/5" delay={i * 0.15 + 0.2} />
            </motion.div>
          ))}
        </div>
      )}
    </div>
  )
}

function Shimmer({ className, delay }: { className: string; delay: number }) {
  return (
    <div className={cn("relative overflow-hidden rounded-full bg-muted", className)}>
      <motion.div
        className="absolute inset-y-0 w-1/2 bg-linear-to-r from-transparent via-primary/30 to-transparent"
        initial={{ x: "-120%" }}
        animate={{ x: "260%" }}
        transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut", delay }}
      />
    </div>
  )
}
