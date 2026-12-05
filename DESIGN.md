---
name: Samvad
description: A voice-first, two-way medical interpreter for Indian clinics; one compact, light, Apple-derived world for the doctor app and its public landing page.
colors:
  action-blue: "#0066cc"
  focus-blue: "#0071e3"
  parchment: "#f5f5f7"
  white-sheet: "#ffffff"
  ink: "#1d1d1f"
  graphite-tile: "#272729"
  pearl: "#fafafc"
  mist: "#f0f0f0"
  hover-grey: "#f0f0f2"
  quiet-ink: "#6e6e73"
  hairline: "#e0e0e0"
  input-stroke: "#e3e3e8"
  verified-green: "#1b7f3b"
  verified-wash: "#e8f5ec"
  caution-amber: "#8a5300"
  caution-wash: "#fff4dc"
  danger-red: "#c4001a"
  danger-wash: "#fdecee"
  field-deep-blue: "#0b4f99"
  sky-on-ink: "#8ab8ff"
  ash-on-ink: "#a1a1a6"
  keycap-base: "#c7c7cc"
typography:
  marketing-display:
    fontFamily: "Inter Variable, Noto Sans (per script), system-ui, sans-serif"
    fontSize: "38px"
    fontWeight: 700
    lineHeight: 1.06
    letterSpacing: "-0.03em"
  marketing-headline:
    fontFamily: "Inter Variable, Noto Sans (per script), system-ui, sans-serif"
    fontSize: "32px"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.03em"
  title:
    fontFamily: "Inter Variable, Noto Sans (per script), system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  lead:
    fontFamily: "Inter Variable, Noto Sans (per script), system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.625
  body:
    fontFamily: "Inter Variable, Noto Sans (per script), system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.43
    fontFeature: "\"ss03\""
  label:
    fontFamily: "Inter Variable, Noto Sans (per script), system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.33
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.8
rounded:
  control: "6px"
  sm: "8px"
  cta: "10px"
  md: "11px"
  lg: "14px"
  xl: "18px"
  bubble: "20px"
  pill: "9999px"
spacing:
  root: "15px"
  control: "36px"
  patient-target: "64px"
  shell-max: "76rem"
  shell-gutter: "20px"
  shell-gutter-wide: "32px"
  section-y: "6rem"
  section-y-wide: "8rem"
components:
  button-primary:
    backgroundColor: "{colors.action-blue}"
    textColor: "{colors.white-sheet}"
    rounded: "{rounded.control}"
    height: "2rem"
    padding: "0 0.75rem"
  button-outline:
    backgroundColor: "{colors.parchment}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "2rem"
    padding: "0 0.75rem"
  button-ghost:
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "2rem"
    padding: "0 0.75rem"
  button-ghost-hover:
    backgroundColor: "{colors.hover-grey}"
  cta-primary:
    backgroundColor: "{colors.action-blue}"
    textColor: "{colors.white-sheet}"
    rounded: "{rounded.cta}"
    height: "48px"
    padding: "0 24px"
  cta-outline:
    backgroundColor: "{colors.white-sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.cta}"
    height: "48px"
    padding: "0 24px"
  cta-inverse:
    backgroundColor: "{colors.white-sheet}"
    textColor: "{colors.field-deep-blue}"
    rounded: "{rounded.cta}"
    height: "48px"
    padding: "0 24px"
  input:
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: "2rem"
    padding: "4px 10px"
  card:
    backgroundColor: "{colors.white-sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    padding: "1rem"
  badge:
    backgroundColor: "{colors.action-blue}"
    textColor: "{colors.white-sheet}"
    rounded: "{rounded.pill}"
    height: "1.25rem"
    padding: "2px 8px"
  keycap:
    backgroundColor: "{colors.white-sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    height: "48px"
    padding: "0 20px"
  bubble-doctor:
    backgroundColor: "{colors.action-blue}"
    textColor: "{colors.white-sheet}"
    rounded: "{rounded.bubble}"
    padding: "12px 16px"
  bubble-patient:
    backgroundColor: "{colors.white-sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.bubble}"
    padding: "12px 16px"
  language-chip-voiced:
    backgroundColor: "{colors.white-sheet}"
    textColor: "{colors.field-deep-blue}"
    rounded: "{rounded.lg}"
    padding: "12px 16px"
---

# Design System: Samvad

## Overview

**Creative North Star: "The Quiet Consulting Room"**

Samvad is one world: an Apple-derived, light-by-default clinical interface where a parchment ground holds white sheets, near-black ink carries the words, and a single blue is the only thing that ever asks to be pressed. The doctor app runs this world compact (a 15px root, rem-scaled controls, dense one-screen layouts) because doctors work it at a laptop mid-consultation. The public landing page runs the same world at marketing scale: bigger Inter display type with tight tracking, generous section rhythm, physical keycaps, and the logo's two speech bubbles promoted to two full-bleed fields (blue for languages, ink for the Wispr Flow band). Nothing on the landing page introduces a new colour family, typeface, or radius family; it enlarges what the app already uses.

The world is calm by design. Status colour (green, amber, red) carries clinical safety meaning and nothing else. Motion is small and causal: bubbles rise into place, the voice orb swells with a voice level, keycaps sink and light amber when pressed. Every Indian script renders in its own Noto face at its own line height, and Latin-only effects (negative tracking) switch off for Indic text.

Depth is mostly tonal (parchment under white, hairline rings) with soft, low-opacity ambient shadows only where something floats: chat bubbles, primary CTAs, the sample report sheet, popovers.

**Key Characteristics:**
- Parchment ground, white sheets, ink text; one interactive blue.
- Compact doctor UI (15px root); marketing scale only on the public landing page.
- Status colours are safety semantics, never decoration.
- Inter for Latin, a Noto face per script; RTL and Nastaliq handled.
- Speech-bubble grammar: doctor right in blue, patient left on white, original above translation.
- Light default with a full dark theme; reduced motion respected, with the voice orb and loaders exempt.

## Colors

A near-neutral Apple palette with one saturated blue and three safety hues held in reserve.

### Primary
- **Action Blue** (#0066cc): the sole interactive colour. Primary buttons, links, the selected tab, the doctor's chat bubbles, the Samvad logo's front bubble, and the full-bleed language field on the landing page. In dark mode buttons use Focus Blue (#0071e3) because white text on Sky Link Blue (#2997ff) fails contrast; only inline links take #2997ff.
- **Focus Blue** (#0071e3): the 2px focus outline (offset 2px) on every focusable element, and the dark-mode button fill.

### Neutral
- **Parchment** (#f5f5f7): the page canvas everywhere, including the sidebar.
- **White Sheet** (#ffffff): cards, popovers, the landing page's alternating sections, keycap tops, patient bubbles.
- **Ink** (#1d1d1f): all body text, and the full-bleed Wispr Flow band and dark tiles on the landing page.
- **Graphite Tile** (#272729): the inverse surface; becomes the card colour in dark mode.
- **Pearl** (#fafafc): secondary button fill.
- **Mist** (#f0f0f0): muted fills and skeleton blocks.
- **Hover Grey** (#f0f0f2): the hover fill of outline and ghost buttons and menu rows.
- **Quiet Ink** (#6e6e73): secondary text. Chosen over Apple's #7a7a7a, which fails WCAG AA on white.
- **Hairline** (#e0e0e0): borders, dividers, ring outlines on cards.
- **Input Stroke** (#e3e3e8): input borders.

### Field colours (landing page, theme-independent)
- **Field Deep Blue** (#0b4f99): text on white chips and the inverse CTA inside the Action Blue field.
- **Sky on Ink** (#8ab8ff): links, check marks and icons on the ink band and dark tiles.
- **Ash on Ink** (#a1a1a6): secondary text on ink (also the dark theme's muted text).
- **Keycap Base** (#c7c7cc): the 4px base and border of a keycap.

### Safety semantics
- **Verified Green** (#1b7f3b) on **Verified Wash** (#e8f5ec): confirmed, approved, locked-from-translation states.
- **Caution Amber** (#8a5300) on **Caution Wash** (#fff4dc): drafts awaiting the doctor, confidence gates, the prototype notice.
- **Danger Red** (#c4001a) on **Danger Wash** (#fdecee): errors and destructive actions; also the destructive token.

### Named Rules
**The One Blue Rule.** Action Blue is the only colour that means "you can press this". No second accent, no gradient, no tinted secondary buttons.

**The Safety-Only Status Rule.** Green, amber and red appear only to state a clinical or data-safety fact (verified, needs approval, error). Never as decoration, category colour or illustration. One owner-approved exception: the landing keycaps light **Key Amber** (#ffc53d cap, #d99200 base, #3d2600 text) for 650ms when pressed. It is a distinct, brighter amber from Caution Amber and appears nowhere else. A second: the small filled heart (#e0344a) in the footer credit "Designed with ♥ by Team Vanguard".

**The Two Fields Rule.** On marketing surfaces, at most two sections leave the light ground: one Action Blue field and one Ink band, mirroring the logo's two bubbles. Everything else stays parchment or white.

## Typography

**Display Font:** Inter Variable (with system-ui, -apple-system, sans-serif)
**Body Font:** Inter Variable, falling through Noto Sans Devanagari, Bengali, Gujarati, Gurmukhi, Kannada, Malayalam, Oriya, Tamil, Telugu, Meetei Mayek, Ol Chiki and Noto Naskh Arabic by unicode-range
**Label/Mono Font:** system monospace, for commands and timers only

**Character:** One neutral grotesque carries every role; hierarchy comes from size, weight and tracking, not from a second family. Native scripts sit in their own Noto face so a Tamil word looks like Tamil, not a fallback.

### Hierarchy
- **Marketing Display** (700, 24px phone / 30px tablet / 38px desktop, 1.08, -0.025em): the landing hero headline only, set as two slot-reel lines.
- **Marketing Headline** (700, 23 / 28 / 32px, 1.1, -0.03em, max 20ch, balanced): landing section titles. The heading stands alone with no label above it.
- **Title** (600, 22px, -0.02em): step names, sub-section heads; the app's card titles use the base rem size at 500.
- **Lead** (400, 15px, 1.625, 44-58ch): the paragraph under a landing section title, in Quiet Ink.
- **Body** (400, 0.875rem at the 15px root, ss03 on): all doctor-app text; landing body copy runs at 16px.
- **Label** (500, 12px): speaker labels, chip text, status pills, fine print.
- **Mono** (13px, 1.8): the run-it-yourself commands and tabular timers.

### Named Rules
**The Script Respect Rule.** Indic-language text gets letter-spacing 0 and line-height 1.6; Urdu and Kashmiri use Noto Nastaliq at line-height 2. Negative tracking is Latin-only.

**The Compact Root Rule.** The doctor app's root font size is 93.75% (15px), so every rem-sized control scales down together while honouring the browser zoom setting. Marketing surfaces size in px on top of that root.

## Layout

The doctor app is dense and fits one viewport: rem-based shadcn controls, a 52px collapsed sidebar rail, data tables that truncate rather than scroll sideways. Controls target 36px; anything a patient touches targets 64px.

The landing page uses a single centred shell (max 76rem, 20px gutters, 32px from 640px) and a section rhythm of 6rem top and bottom, 8rem from 640px. Sections alternate parchment and white, with the two full-bleed fields breaking the alternation. Content inside sections uses asymmetric two-column grids (a wide text column beside a 26-30rem column) that collapse to one column below 1024px. Lists of steps and rules are ruled rows (hairline top and bottom borders), not card grids.

The hero centres a two-line headline, one subline, the 192px orb (128px phone, 176px tablet), the keycaps and the CTAs inside the first 1440x900 viewport. During playback a three-column grid (1fr, 15rem, 1fr) puts patient turns left of the orb and doctor turns right, one turn per row; phones stack them under the orb. Keycaps hide below 640px.

Breakpoints are Tailwind's defaults: 640, 768, 1024, 1280px.

## Elevation & Depth

Depth is tonal first: white sheets on a parchment ground, outlined by a 1px hairline ring (cards use ink at 10% opacity). Shadows are soft, negative-spread and low-opacity, and appear only on things that float or that the eye must land on. The sticky header uses a frosted bar (80% background, saturate 180%, 20px blur), the one sanctioned backdrop blur.

### Shadow Vocabulary
- **Resting** (`box-shadow: 0 1px 2px rgb(0 0 0 / 0.06)`): app controls at rest.
- **Floating** (`box-shadow: 0 10px 30px -8px rgb(0 0 0 / 0.18), 0 2px 6px rgb(0 0 0 / 0.06)`): menus and popovers.
- **Bubble** (`box-shadow: 0 10px 30px -18px rgb(0 0 0 / 0.35)`): chat bubbles; blue bubbles tint it with Action Blue at 80%.
- **CTA glow** (`box-shadow: 0 8px 20px -10px rgb(0 102 204 / 0.7)`): the primary marketing button.
- **Sheet on ink** (`box-shadow: 0 30px 60px -30px rgb(0 0 0 / 0.8)`): a light sheet sitting on the ink band.

### Named Rules
**The Frosted-Once Rule.** Backdrop blur belongs to the sticky top bar only.

## Shapes

Apple's continuous-corner grammar on a fixed ladder: 6px on compact app buttons, 8px on inputs and small inline panels, 10px on marketing CTAs, 11px on keycaps (the base radius), 14px on specimen panels, chips and code blocks, 18px on cards and tiles, 20px on chat bubbles, full pill on badges and status chips. A chat bubble cuts one corner to 6px on its speaker's side (bottom-right for the doctor, bottom-left for the patient). The logo is two overlapping rounded speech bubbles; that silhouette, not a decorative shape, is the system's signature form.

## Components

### Buttons
Solid, quiet, colour-only transitions.
- **Shape:** gently squared (6px) in the app; softer (10px) at marketing scale.
- **Primary:** Action Blue fill, white text, 2rem tall (30px at the 15px root), darkening to 90% on hover. Marketing CTAs are 48px tall with 24px side padding, 16px semibold text, the CTA glow, and a 1px press-down on active.
- **Hover / Focus:** hover changes fill only; focus shows a 2px Focus Blue ring offset 2px.
- **Outline / Ghost / Secondary:** outline is a 1px input-stroke border on the canvas, filling Hover Grey on hover; ghost shows a fill only on hover; secondary is Pearl. The marketing outline is a white sheet with a hairline ring that darkens on hover. Inside the blue field the inverse CTA is white with Field Deep Blue text.
- **Spinners** appear only inside buttons, for actions (save, generate, delete).

### Chips and badges
- **Style:** full-pill, 12px medium text. Default badges are Action Blue; status chips use a safety wash with its matching text colour (Caution Wash with Caution Amber for "Draft, needs approval"; Verified Wash with Verified Green for "Name and dose never translated").
- **State:** a selected queue tab is Action Blue on white text; unselected tabs are Parchment with Quiet Ink text.

### Cards / Containers
- **Corner Style:** 18px.
- **Background:** White Sheet on Parchment (Graphite Tile in dark mode).
- **Shadow Strategy:** none at rest; a 1px ink-at-10% ring defines the edge.
- **Internal Padding:** 1rem (0.75rem for the small size).
- Floating labels on inputs inside cards, dialogs and sheets take the container's fill so the label masks the border line.

### Inputs / Fields
- **Style:** 1px Input Stroke border, transparent fill (tinted in dark mode), 8px corners, 2rem tall.
- **Floating label:** the label sits inside the empty box and floats onto the border at 75% scale on focus or when filled, truncating with an ellipsis rather than wrapping.
- **Focus:** border turns Focus Blue with a 3px ring at 50% opacity.
- **Error / Disabled:** error swaps the border to Danger Red with a 20% ring; disabled drops to 50% opacity.

### Navigation
- **App:** a parchment sidebar that collapses to a 52px icon rail; row text fades and slides 8px out over 180ms.
- **Landing:** a 64px frosted sticky bar with the logo mark and wordmark (16px semibold, -0.02em), 12.5px Quiet Ink section links that turn Ink on hover, and a compact Sign in link (30px tall, 8px corners, hairline ring, Action Blue text). Section links hide below 1024px.
- **Landing footer (large type):** on parchment, never a third colour field. A brand cell plus link columns (Product, Project, Built with, Team; two per row on phones) with 14px semibold Ink headings and 15px Quiet Ink links that turn Ink on hover. A hairline rule, then a caption line (the team credit and licence). Last comes "Samvad" in Ink at 25.5vw, bold, -0.04em, centred and cropped by the page's bottom edge. It rises from 22% lower into place as the footer scrolls in, and stays still under reduced motion. The wordmark is decorative (aria-hidden); the brand cell carries the name.

### Loading states
Every page shows the shape of what is coming with skeleton blocks (Mist, rounded, pulsing) announced to screen readers through a polite live region. Long-running work uses the pixel-grid loader with a shimmering label and a mono elapsed timer.

### Keycap (signature)
A physical key: white top, 1px Keycap Base border with a 4px bottom base, 11px corners, 48px tall, 15px semibold label. Pressed, it drops 2px and the base thins to 2px over 150ms. Keycaps state a real shortcut (Ctrl+Space) and never decorate.

### Conversation bubble (signature)
The product's core grammar. A small speaker label (12px Quiet Ink) above a bubble, max 24rem. Doctor bubbles align right in Action Blue with white text; patient bubbles align left on White Sheet with Ink text. The original words sit on top (15px medium), the translation below (14px, white at 80% or Quiet Ink) once it has been spoken. Bubbles enter rising from a few pixels with the ease-out curve (0.16, 1, 0.3, 1) over 450ms; reduced motion removes the rise.

### Voice orb (signature)
The LiveOrb from the interpreter, reused on the landing page as a 192px press target. Its swell follows a voice level and its state (idle, listening, thinking, speaking) follows the conversation. It keeps moving under reduced motion by design, as do the loaders.

### Language chip (landing, blue field)
A 14px-corner chip with the language in its native script (22-26px semibold, in its own Noto face and direction) above the English name (12px). Voiced languages are white with Field Deep Blue text and a microphone icon; text-only languages are a 1.5px white-at-55% inset ring on the blue.

## Do's and Don'ts

### Do:
- **Do** use Action Blue (#0066cc) for every pressable thing and nothing else.
- **Do** keep the doctor app compact: the 15px root, rem controls, 36px control target, one-screen layouts.
- **Do** size anything a patient touches to 64px.
- **Do** render each Indian script in its Noto face with letter-spacing 0 and line-height 1.6 (Nastaliq at 2).
- **Do** show skeletons shaped like the coming content, and keep spinners inside action buttons.
- **Do** put the patient's original words above the translation in every bubble.
- **Do** let animations finish instantly under reduced motion (duration 0.01ms, one iteration), exempting only the voice orb, the prompt bar's beam and loaders.
- **Do** label any demonstration conversation or report as sample data.

### Don't:
- **Don't** use green, amber or red for anything other than a safety or data-state fact.
- **Don't** introduce a second accent colour, a gradient, or a second text typeface.
- **Don't** apply negative letter-spacing to Indic or Arabic-script text.
- **Don't** use backdrop blur anywhere but the sticky top bar.
- **Don't** take more than two sections off the light ground on a marketing page (one blue field, one ink band).
- **Don't** put white text on #2997ff; dark-mode buttons stay #0071e3.
- **Don't** pass a placeholder to a floating-label input; the empty placeholder is what lets the label sit inside.
