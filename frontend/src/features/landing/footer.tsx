import { Heart } from "lucide-react"
import { motion, useReducedMotion, useScroll, useTransform } from "motion/react"
import { useRef } from "react"
import { Link } from "react-router"

import { LogoMark } from "@/components/brand/logo"

import { DRIVE_URL, LIVE_APP_URL, REPO_URL, TEAM, WISPR_URL } from "./content"

type FooterLink = { label: string; href: string; external?: boolean; route?: boolean }

const COLUMNS: { title: string; id?: string; links: FooterLink[] }[] = [
  {
    title: "Product",
    links: [
      { label: "How it works", href: "#how-it-works" },
      { label: "Languages", href: "#languages" },
      { label: "Safety", href: "#safety" },
      { label: "Wispr Flow", href: "#wispr-flow" },
      { label: "Under the hood", href: "#tech" },
      { label: "FAQ", href: "#faq" },
      { label: "Sign in", href: "/sign-in", route: true },
    ],
  },
  {
    title: "Project",
    links: [
      { label: "GitHub repository", href: REPO_URL, external: true },
      { label: "Live app", href: LIVE_APP_URL, external: true },
      { label: "Project documents", href: DRIVE_URL, external: true },
      { label: "Run it yourself", href: "#try" },
      { label: "Apache 2.0 licence", href: `${REPO_URL}/blob/main/LICENSE`, external: true },
    ],
  },
  {
    title: "Built with",
    links: [
      { label: "Sarvam AI", href: "https://www.sarvam.ai", external: true },
      { label: "Claude on Amazon Bedrock", href: "https://aws.amazon.com/bedrock/anthropic/", external: true },
      { label: "Wispr Flow", href: WISPR_URL, external: true },
      { label: "Supabase", href: "https://supabase.com", external: true },
      { label: "Google Calendar", href: "https://workspace.google.com/products/calendar/", external: true },
    ],
  },
]

const linkClass = "text-[13px] text-muted-foreground transition-colors duration-150 hover:text-foreground"

function FooterAnchor({ link }: { link: FooterLink }) {
  if (link.route) {
    return (
      <Link to={link.href} className={linkClass}>
        {link.label}
      </Link>
    )
  }
  return (
    <a href={link.href} className={linkClass} {...(link.external ? { target: "_blank", rel: "noreferrer" } : {})}>
      {link.label}
    </a>
  )
}

/**
 * Large-type footer: link columns and the team, then "Samvad" set across the full width and
 * cropped by the page’s bottom edge. The wordmark rises a little as the footer scrolls in.
 */
export function LandingFooter() {
  const wordRef = useRef<HTMLDivElement>(null)
  const reduced = !!useReducedMotion()
  const { scrollYProgress } = useScroll({ target: wordRef, offset: ["start end", "end end"] })
  const y = useTransform(scrollYProgress, [0, 1], ["22%", "0%"])

  return (
    <footer className="overflow-hidden bg-background">
      <div className="mx-auto max-w-[90rem] px-5 pt-20 sm:px-8 sm:pt-24">
        <div className="grid grid-cols-2 gap-x-6 gap-y-12 md:grid-cols-[1.3fr_repeat(4,1fr)] md:gap-8">
          <div className="col-span-2 flex max-w-[18rem] flex-col gap-4 md:col-span-1">
            <span className="flex items-center gap-2.5 text-[16px] font-semibold tracking-[-0.02em]">
              <LogoMark />
              Samvad
            </span>
            <p className="text-[13px] leading-relaxed text-muted-foreground">A voice-first medical interpreter for Indian clinics.</p>
          </div>

          {COLUMNS.map((col) => (
            <nav key={col.title} aria-label={col.title} className="flex flex-col gap-3">
              <h2 className="text-[12.5px] font-semibold text-foreground">{col.title}</h2>
              <ul className="flex flex-col gap-2.5">
                {col.links.map((link) => (
                  <li key={link.label}>
                    <FooterAnchor link={link} />
                  </li>
                ))}
              </ul>
            </nav>
          ))}

          <div id="team" className="flex scroll-mt-24 flex-col gap-3">
            <h2 className="text-[12.5px] font-semibold text-foreground">Team</h2>
            <ul className="flex flex-col gap-3.5">
              {TEAM.map((m) => (
                <li key={m.github} className="flex flex-col">
                  <a
                    href={`https://github.com/${m.github}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[13px] font-medium text-foreground underline-offset-4 hover:underline"
                  >
                    {m.name}
                  </a>
                  <span className="text-[12px] text-muted-foreground">
                    {m.role} · <span className="whitespace-nowrap">@{m.github}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-20 flex flex-col gap-2 border-t border-border pt-6 text-[12px] text-muted-foreground">
          <p className="text-pretty">
            Designed with <Heart className="inline size-3.5 -translate-y-px fill-heart text-heart" aria-label="love" role="img" /> by Team Vanguard.
            Open source under Apache 2.0.
          </p>
        </div>
      </div>

      {/* The wordmark: full-bleed, bottom cropped by the page edge. Decorative; the name is above. */}
      <div ref={wordRef} aria-hidden="true" className="relative mt-6 h-[17vw] select-none sm:mt-8">
        <motion.span
          style={reduced ? undefined : { y }}
          className="absolute inset-x-0 top-0 block text-center text-[25.5vw] leading-[0.8] font-bold tracking-[-0.04em] text-foreground"
        >
          Samvad
        </motion.span>
      </div>
    </footer>
  )
}
