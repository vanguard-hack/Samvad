import { ArrowUp } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"

/**
 * A round button pinned to the bottom-right corner that takes the reader back to the top.
 * It appears once the hero has scrolled away and hides again near the top. Focus moves to
 * <main> so a keyboard user carries on from the start of the page, not from the button.
 */
export function BackToTop() {
  const reduced = !!useReducedMotion()
  const [shown, setShown] = useState(false)

  useEffect(() => {
    let frame = 0
    const check = () => {
      frame = 0
      setShown(window.scrollY > window.innerHeight * 0.9)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check)
    }
    check()
    window.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("resize", onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("scroll", onScroll)
      window.removeEventListener("resize", onScroll)
    }
  }, [])

  const toTop = () => {
    window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" })
    document.getElementById("main")?.focus({ preventScroll: true })
  }

  return (
    <AnimatePresence>
      {shown && (
        <motion.button
          type="button"
          onClick={toTop}
          aria-label="Back to top"
          title="Back to top"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.9 }}
          transition={{ duration: reduced ? 0.15 : 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="fixed right-5 bottom-5 z-40 inline-flex size-11 cursor-pointer items-center justify-center rounded-full bg-surface text-foreground shadow-cta ring-1 ring-border transition-colors hover:bg-background hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:right-8 sm:bottom-8"
        >
          <ArrowUp className="size-[18px]" aria-hidden="true" />
        </motion.button>
      )}
    </AnimatePresence>
  )
}
