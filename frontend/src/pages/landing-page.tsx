import { useEffect } from "react"
import { Link } from "react-router"

import { LogoMark } from "@/components/brand/logo"
import { NAV_LINKS, REPO_URL } from "@/features/landing/content"
import { BackToTop } from "@/features/landing/back-to-top"
import { BrandLogo } from "@/features/landing/brand-logos"
import { DemoHero } from "@/features/landing/demo-hero"
import { LandingFooter } from "@/features/landing/footer"
import { Access, Assistant, Close, Faq, HowItWorks, Languages, Safety, Tech, WisprFlow } from "@/features/landing/sections"

/** Public landing page: what signed-out visitors see at "/". Signed-in doctors get the queue. */
export function LandingPage() {
  useEffect(() => {
    const previous = document.title
    document.title = "Samvad: a voice-first medical interpreter for Indian clinics"
    return () => {
      document.title = previous
    }
  }, [])

  return (
    // Always dark, whatever theme the visitor's app setting or system asks for: `dark` here
    // switches every token inside the page without touching the app's own theme.
    <div className="landing dark min-h-svh bg-background text-foreground [color-scheme:dark]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2">
        Skip to content
      </a>
      <header className="frosted sticky top-0 z-40 border-b border-border/60">
        <nav aria-label="Main" className="mx-auto flex h-16 max-w-[90rem] items-center justify-between gap-6 px-5 sm:px-8">
          <Link to="/" className="flex items-center gap-2.5 text-[16px] font-semibold tracking-[-0.02em]">
            <LogoMark />
            Samvad
          </Link>
          <ul className="hidden items-center gap-7 text-[12.5px] text-muted-foreground lg:flex">
            {NAV_LINKS.map((l) => (
              <li key={l.href}>
                <a href={l.href} className="transition-colors hover:text-foreground">
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-5">
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="Samvad on GitHub"
              title="GitHub"
              className="inline-flex size-8 items-center justify-center rounded-[8px] text-muted-foreground transition-colors hover:bg-surface hover:text-foreground"
            >
              <BrandLogo name="github" className="size-[18px]" />
            </a>
            <Link to="/sign-in" className="inline-flex h-8 items-center rounded-[8px] px-3.5 text-[12.5px] font-semibold text-link ring-1 ring-border transition-colors hover:bg-surface">
              Sign in
            </Link>
          </div>
        </nav>
      </header>

      {/* On the dark page the section greys sit a shade apart, so a hairline marks each edge. */}
      <main id="main" tabIndex={-1} className="outline-none [&>section:not(:first-child)]:border-t [&>section:not(:first-child)]:border-border">
        <DemoHero />
        <HowItWorks />
        <Languages />
        <Access />
        <Safety />
        <WisprFlow />
        <Assistant />
        <Tech />
        <Faq />
        <Close />
      </main>

      <LandingFooter />
      <BackToTop />
    </div>
  )
}
