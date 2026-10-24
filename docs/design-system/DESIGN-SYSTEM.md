# Design System — Master Reference

> **shadcn/ui IS the design system.** This repo documents what we add on top:
> brand colors, GSAP animation presets, component customizations, and logo assets.

---

## 1. Foundation

| Layer | Tool | Reference |
|-------|------|-----------|
| **UI Components** | [shadcn/ui](https://ui.shadcn.com/) — radix-sera style, neutral base color | Install per their CLI docs. Use as-is. |
| **Styling** | [Tailwind CSS](https://tailwindcss.com/) (v4, OKLCH) | Comes with shadcn. Use their utilities. |
| **Animation** | [GSAP v3](https://gsap.com/docs/v3/) | `npm install gsap`. Use our presets. |
| **Color Format** | OKLCH | Current shadcn/Tailwind v4 standard. |
| **Heading Font** | Tablet Gothic | All headings — `.h0` and `h1`–`h4`. **Commercial** (not on Google Fonts) — load via [Adobe Fonts](https://fonts.adobe.com/) or self-host. Fallback: Trebuchet MS / Segoe UI. |
| **Body Font** | [Lora](https://fonts.google.com/specimen/Lora) | Serif. Body prose — paragraphs, leads, blockquotes. Italic allowed for emphasis. |
| **UI / Utility Font** | Tablet Gothic (same family as headings) | Buttons, inputs, nav, labels, badges, captions. System UI is only the fallback. |
| **Icons** | [Hugeicons](https://hugeicons.com/) | Default icon library. |
| **Border Radius** | Subtle (`--radius: 0.125rem`) | radix-sera, softened to a very subtle rounding (preset ships `0`). |

### Framework Variants

The table above assumes a React-based project. For other frameworks, swap the framework-specific packages:

| Framework | UI Components | Icons |
|-----------|--------------|-------|
| **React** (default) | [shadcn/ui](https://ui.shadcn.com/) — `npx shadcn@latest init` | `npm install hugeicons-react` |
| **Svelte** | [shadcn-svelte](https://www.shadcn-svelte.com/) — `npx shadcn-svelte@latest init` | `npm install @hugeicons/svelte` |

Everything else — CSS tokens, GSAP, fonts, Tailwind — is framework-agnostic and requires no changes.

### Theme Configuration

Generated from: `shadcn/create`

| Setting | Value |
|---------|-------|
| Base | Radix |
| Style | **radix-sera** — Subtle corners, neutral (shadcn preset `b1oVyysq`) |
| Base Color | **neutral** — Achromatic grays (OKLCH chroma 0) |
| Theme | neutral |
| Font | **Tablet Gothic** (headings + UI/utility) + **Lora** (body prose) |
| Icon Library | Hugeicons |
| Radius | Subtle (`0.125rem`) |
| Menu Accent | Bold |
| Menu Color | Default |

### Cardinal Rules

1. **shadcn defaults first.** Never replace semantic tokens (`--primary`, `--background`, etc.) with brand colors.
2. **Brand colors are additive.** Apply via `--brand-*` properties only when explicitly specified.
3. **GSAP for motion.** Use presets from `animations/presets.js`. Don't invent new durations/easings.
4. **Respect reduced motion.** Every animation checks `prefers-reduced-motion`.
5. **Never edit shadcn source.** Customise via CSS overrides, Tailwind composition, or wrapper components.
6. **Tablet Gothic for headings AND UI/utility; Lora for body prose.** `.h0` and `h1`–`h4` use Tablet Gothic (600–700); UI/utility (buttons, inputs, nav, labels, badges, captions) also uses Tablet Gothic. Body prose (paragraphs, leads, blockquotes) uses Lora 400 — italic allowed for emphasis. Tablet Gothic is commercial — self-hosted under `assets/fonts/` (fallback: Trebuchet MS / Segoe UI / system-ui).
7. **Use Hugeicons.** Default icon set for all UI elements and illustrations.

---

## 2. Typography

### Font Stack

| Role | Font Family | Weight Range | Usage |
|------|-------------|-------------|-------|
| **Display** (`.h0`) | `"Tablet Gothic", "Trebuchet MS", "Segoe UI", system-ui, sans-serif` | 700 | Hero / landing display text — huge |
| **H1** | `"Tablet Gothic", "Trebuchet MS", "Segoe UI", system-ui, sans-serif` | 700 | Page-level titles and hero headings |
| **Headlines** (h2–h4) | `"Tablet Gothic", "Trebuchet MS", "Segoe UI", system-ui, sans-serif` | 600–700 | Section headers, card titles, sub-headings |
| **Body prose** | `"Lora", Georgia, "Times New Roman", serif` | 400–700 | Paragraphs, lead text, blockquotes, descriptive copy. Italic for emphasis. |
| **UI / Utility** | `"Tablet Gothic", "Trebuchet MS", "Segoe UI", system-ui, sans-serif` | 400–700 | Buttons, inputs, nav links, labels, badges, captions, tooltips — same stack as headings |
| **Code** | `"Geist Mono", "SF Mono", "Fira Code", Consolas, monospace` | 400 | Code blocks, inline code, terminal |

### Installation

```html
<!-- Google Fonts — Lora (body prose) -->
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,400;0,500;0,600;0,700;1,400;1,600&display=swap" rel="stylesheet">

<!-- Tablet Gothic (headings) — COMMERCIAL, self-hosted under assets/fonts/.
     Link the bundled @font-face stylesheet (weights 400 / 600 / 700): -->
<link rel="stylesheet" href="assets/fonts/tablet-gothic.css">
```

> **Tablet Gothic is self-hosted.** The TTF files live in `assets/fonts/tablet gothic/` (weights 400 / 600 / 700) and are wired up by [`assets/fonts/tablet-gothic.css`](assets/fonts/tablet-gothic.css) via `@font-face`. Link that stylesheet on any page that has headings. It is a commercial typeface — keep its license with the project. If the files are missing, headings fall back to Trebuchet MS / Segoe UI.

### CSS Setup

```css
body {
  font-family: "Lora", Georgia, "Times New Roman", serif;  /* body prose */
  font-weight: 400;
  line-height: 1.6;
}

/* Headings AND UI/utility both use Tablet Gothic — only body prose is Lora */
h1, h2, h3, h4, .h0,
button, input, select, textarea, label, nav, .badge, .kicker, caption, figcaption {
  font-family: "Tablet Gothic", "Trebuchet MS", "Segoe UI", system-ui, sans-serif;
}
h1 { font-weight: 700; }
h2 { font-weight: 700; }
h3, h4 { font-weight: 600; }

.h0 {
  font-weight: 700;
  font-size: clamp(3.5rem, 8vw, 6rem);
  line-height: 1.0;
  letter-spacing: -0.02em;
}
```

> **`.h0` is the canonical display-scale class.** A `.hero-title` class was used in earlier project files; as of `[2026.02.19]` it was aligned to identical values as `.h0` and is no longer part of the design system. In all new code, use `.h0` directly.

```css
h1 {
  font-size: clamp(2rem, 4vw, 2.75rem);   /* 32px → 44px */
}

h2 {
  font-size: clamp(1.5rem, 3vw, 1.75rem); /* 24px → 28px */
}

code, pre {
  font-family: "Geist Mono", "SF Mono", "Fira Code", Consolas, monospace;
}
```

### Font Usage Rules

Two families do the work: **Tablet Gothic** for everything structural and interactive — headings *and* UI/utility — and **Lora** for body prose. Within Tablet Gothic, hierarchy comes from weight, size, colour, and spacing (not a family switch).

#### Rule 1 — Font Family Roles

| Family | Role | Scale |
|--------|------|-------|
| Tablet Gothic | Headings + UI/utility | `.h0`, `h1`–`h4`, display/section/card titles, prominent stat figures — **and** all UI: nav links, button text, inputs, labels, badge text, captions, tooltips, kickers, metadata |
| Lora | Body prose | Paragraphs, lead text, blockquotes, descriptive copy. Italic permitted for emphasis. |

Monospace (Geist Mono) is always permitted for code. **System UI is no longer a primary role** — it survives only as a fallback inside the Tablet Gothic stack. Tablet Gothic is commercial — see Installation for loading.

```
✅ Heading + buttons + labels in Tablet Gothic; paragraphs in Lora — the standard page
✅ Nav link, badge, input label, caption — Tablet Gothic (UI/utility)
❌ A button or nav label set in Lora — controls are Tablet Gothic
❌ A running paragraph set in Lora's place, in Tablet Gothic — body prose is Lora
```

#### Rule 2 — Reading Typography

Informed by studying ZEIT Online's article pages (which use the very same Tablet Gothic
as their sans, over a serif in exactly our Lora role). Tokens in `tokens/typography.yaml`.

| Context | Size | Line height | Measure |
|---------|------|-------------|---------|
| Body prose (decks, cards) | `clamp(1rem, 1.5vw, 1.1875rem)` (16→19px) | 1.55 | ≤ 60ch |
| Long-form prose (about, articles) | `1.1875rem` (19px) | 1.6 | ≤ 60ch |
| Compact prose (modals) | `1.0625rem` (17px) | 1.6 | ≤ 60ch |

- **Running prose never drops below 16px.** Generous reading sizes beat clever layouts.
- **Display is tight, text is loose.** Headlines at 1.05–1.2 line height; prose at 1.5+.
  Headline size ≈ 2× body.
- **The lede pattern.** A lede/dek may sit at the *same size* as body prose and take its
  hierarchy from the family switch (Tablet Gothic over Lora) plus a muted colour —
  no size jump needed.
- **In-prose subheads: bold sans at body size.** A subhead inside running prose is
  Tablet Gothic 700 at 1.0–1.15× the body size, ink, sentence case. Weight and the
  family switch make the contrast — never shrink a subhead below its prose, mute it,
  or set it in caps (caps + tracking is for *labels*, not subheads).
- **Weight discipline in reading contexts: 400 and 700 only.** Bold belongs to headlines
  and stays scarce. 500/600 are UI weights (buttons, labels, nav, badges) and do not
  appear inside running prose.
- **Colour is the third hierarchy axis**: ink for content, ~80% ink for secondary
  (ledes, bylines), `--muted-foreground` for metadata, and exactly one accent per page.

#### Rule 2 — Tablet Gothic for Structure & Controls; Lora for Prose

Tablet Gothic carries everything except running prose: headings, section/card titles, display figures, and all interactive/utility text (buttons, inputs, nav, labels, badges, captions). Lora carries body prose. The test: **if it's a sentence you sit and read, it's Lora; otherwise it's Tablet Gothic.**

```
✅ <h3 class="card-title">Recent work</h3>            — Tablet Gothic, structural heading
✅ Large stat "2.4M" as a display figure              — Tablet Gothic (display figure)
✅ Button "View project", nav link, input label       — Tablet Gothic (UI/utility)
✅ Paragraph description below the stat               — Lora (body prose)
❌ A <p> of running copy set in Tablet Gothic         — body prose is Lora
```

#### Rule 3 — Hierarchy Within Tablet Gothic

Headings and UI share Tablet Gothic, so separate them with **weight, size, colour, and spacing** — not a different family. Headings sit at 600–700 and heading sizes. UI/utility weight range: `400` (secondary text), `500` (secondary labels), `600` (button text, input values), `700` (strong emphasis, small kickers). `--muted-foreground` colour and `text-transform: uppercase; letter-spacing` add contrast for the smallest labels.

```
✅ .kicker { font-size: 0.65rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; }
   — small metadata label in Tablet Gothic; size + weight set it apart from headings
✅ h2 { font-weight: 700; font-size: clamp(1.5rem, 3vw, 1.75rem); }
   — heading: same family, larger and at a structural level
❌ Reaching for a second sans to distinguish a label from a heading — both are Tablet Gothic; use size/weight
```

#### Rule 4 — The Only Family Switch Is Prose → Lora

Because Tablet Gothic covers headings *and* UI, the single meaningful family decision is: **is this running prose?** If yes → Lora (italic permitted for emphasis). Everything else — titles, figures, controls, labels, captions — is Tablet Gothic.

```
✅ Article paragraph, lead-in sentence, blockquote        — Lora (body prose)
✅ Hero headline, card title, nav, button, badge, caption — Tablet Gothic
❌ A "subtitle" that is actually a full sentence of prose, set in Tablet Gothic — use Lora
```

#### Rule 5 — Web Font Loads Must Be Justified

Every font family loaded (Google Fonts `<link>`, Adobe Fonts kit, `@font-face`, or `next/font`) must be used by at least one visible element on that page. Most pages need **both** Tablet Gothic (headings + UI) and Lora (prose). A screen with no running prose may omit Lora.

> **Lora is loaded from Google Fonts; Tablet Gothic is commercial** and must be supplied via self-hosting (`assets/fonts/tablet-gothic.css`) or Adobe Fonts — it is never auto-available. Confirm it is loaded, or **both headings and UI** render in the Trebuchet MS / Segoe UI fallback.

```
✅ Most pages load both Lora and Tablet Gothic
❌ Forgetting Tablet Gothic now degrades the whole UI (not just headings) to the fallback sans
```

---

## 3. Brand Colors

> **Rule:** These do NOT replace shadcn tokens. They are additional `--brand-*` CSS
> custom properties used only when a design explicitly calls for brand treatment.

### Two-Tier Token System

Brand colors use a **two-tier** structure so every unique hex has its own unambiguous name:

| Tier | Naming | Defined in | Behaviour |
|------|--------|-----------|-----------|
| **Primitive** | `--brand-surface-light`, `--brand-surface-dark` | `:root` only, never redefined | Always resolves to that exact hex regardless of colour mode. Use when an element is always on a specific surface with no `.dark` ancestor (e.g. a forced-dark card). |
| **Semantic / adaptive** | `--brand-surface` | `:root` + `.dark` override | References the appropriate primitive via `var()`. Automatically switches with `.dark`. Use for the majority of UI. |

Most brand colors are **identical** in both modes — the highlights (`--brand-highlight-navy`, `--brand-highlight-light`) and all `--brand-offset-*` accents are single literal-hex variables with no primitive/dark variant. Only the **surface** uses the primitive + adaptive split, since it differs by mode (blush in light, navy in dark).

### Surfaces

| Name | Hex (light) | Hex (dark) | Adaptive variable | Primitive variables |
|------|-------------|-----------|-------------------|----------------------|
| Background | `#FFF3EF` | `#0E1233` | `--brand-surface` | `--brand-surface-light` / `--brand-surface-dark` |

> **`--background` uses brand surfaces.** In light mode `--background: #FFF3EF` (= `--brand-surface-light`). In dark mode `--background: #0E1233` (= `--brand-surface-dark`).

> **Light mode is the default.** With no `.dark` class present, the system renders in light mode (`--background: #FFF3EF`). Dark mode is opt-in — applied by adding `.dark` to a root element via an explicit toggle or a saved preference. Do not auto-apply dark from `prefers-color-scheme` unless a specific design calls for it.

### Highlights (same hex in both modes — no split)

| Color | Hex | CSS Variable |
|-------|-----|-------------|
| Navy | `#0E1233` | `--brand-highlight-navy` |
| Light | `#FFFDFD` | `--brand-highlight-light` |

### Offset Accents (single value — same hex in both modes)

| Color | Hex | CSS Variable |
|-------|-----|-------------|
| Lavender | `#A2A2FA` | `--brand-offset-lavender` |
| Green | `#9BEBA4` | `--brand-offset-green` |
| Yellow | `#FAD384` | `--brand-offset-yellow` |
| Coral | `#F89482` | `--brand-offset-coral` |
| Blue | `#8AB4FB` | `--brand-offset-blue` |

> Each offset is a single literal hex (no `-light`/`-dark` primitive). The previous saturated two-tone offsets were replaced with this softer pastel set.

### Color Usage Philosophy

> **Keep it minimal.** The UI should be mostly neutral. Color is intentional, not decorative noise.

| Tier | Colors | Rule |
|------|--------|------|
| **1. Neutrals (default)** | `--foreground`, `--muted-foreground`, `--border`, `--background`, surfaces, greys | Use for the vast majority of UI. Text, borders, backgrounds, cards, dividers. |
| **2. Brand highlights (purposeful)** | `--brand-highlight-navy`, `--brand-highlight-light` | May be decorative (avatars, badges, accents) but must still serve a purpose — identity, emphasis, or visual hierarchy. Don't scatter brand color without intent. |
| **3. Offset accents (sparing)** | `--brand-offset-lavender`, `--brand-offset-green`, `--brand-offset-yellow`, `--brand-offset-coral`, `--brand-offset-blue` | Use one per composition maximum. Each must earn its place — never two offsets competing in the same section. |
| **4. Non-brand colors (functional only)** | `--destructive` (red), any other non-neutral color | Only when the color itself conveys meaning: errors, warnings, destructive actions, overdue states. Never purely decorative. |

### When to Use Brand Colors

- Hero sections, marketing pages — brand highlights on headings or CTAs
- Status badges, tags — highlight colors for special emphasis
- Illustrated content — brand palette for custom illustrations
- Avatars, branded accents — decorative but purposeful identity touches
- Gradient accents using the brand highlight pair (navy + blue)
- Any element the design **explicitly marks** as "brand colored"

### When NOT to Use

- Standard UI components (buttons, inputs, cards) — use shadcn tokens
- Body text — use `--foreground` / `--muted-foreground`
- Borders — use `--border`
- Error states — use `--destructive`
- Functional indicators where color conveys status (e.g. priority levels) — use neutrals or semantic tokens, not brand colors
- Two offset colors in the same visual section
- `--brand-highlight-light` on light backgrounds (insufficient contrast)
- `--brand-highlight-navy` on dark backgrounds (insufficient contrast)
- Anything not explicitly marked as brand-colored in the design

**Full spec:** [`tokens/brand-colors.yaml`](tokens/brand-colors.yaml)
**CSS variables:** [`tokens/colors.css`](tokens/colors.css)

---

## 4. shadcn/ui radix-sera Theme Reference (neutral)

Source: shadcn preset **radix-sera** (`b1oVyysq`) via [shadcn/create](https://ui.shadcn.com/create) — installed with `npx shadcn@latest init --preset b1oVyysq`.

The neutral base color uses achromatic grays (OKLCH chroma `0`). Key values:

| Token | Light (OKLCH) | Dark (OKLCH) |
|-------|--------------|-------------|
| `--background`† | `#FFF3EF` | `#0E1233` |
| `--foreground` | `oklch(0.145 0 0)` | `oklch(0.985 0 0)` |
| `--primary` | `oklch(0.205 0 0)` | `oklch(0.922 0 0)` |
| `--card` | `oklch(1 0 0)` | `oklch(0.205 0 0)` |
| `--secondary` | `oklch(0.97 0 0)` | `oklch(0.269 0 0)` |
| `--muted` | `oklch(0.97 0 0)` | `oklch(0.269 0 0)` |
| `--accent` | `oklch(0.205 0 0)` | `oklch(0.922 0 0)` |
| `--destructive` | `oklch(0.577 0.245 27.325)` | `oklch(0.704 0.191 22.216)` |
| `--border` | `oklch(0.922 0 0)` | `oklch(1 0 0 / 10%)` |
| `--input` | `oklch(0.922 0 0)` | `oklch(1 0 0 / 15%)` |
| `--ring` | `oklch(0.708 0 0)` | `oklch(0.556 0 0)` |
| `--radius`‡ | `0.125rem` | `0.125rem` |

**Notable:** All neutrals have OKLCH chroma `0` (no hue) — pure grays. `--accent` is **high-contrast / inverted** (near-black on light, near-white on dark), unlike the old soft Gray accent. Dark mode uses **transparency** for borders (`oklch(1 0 0 / 10%)`) and inputs (`oklch(1 0 0 / 15%)`).

> ‡ **`--radius` is softened.** The radix-sera preset ships `--radius: 0` (sharp); we override it to a very subtle `0.125rem` as part of the additive layer.
>
> † **`--background` is our brand surface, not radix-sera's default.** The preset's background is white / near-black neutral; we override it with the brand surface (`#FFF3EF` / `#0E1233`) as part of the additive layer (see §3). Likewise the preset's defaults for font (Inter) and icons (Remix Icon) are **not** adopted — we keep Tablet Gothic / Lora and Hugeicons.

**Full list (all 30+ variables):** [`tokens/colors.css`](tokens/colors.css)

### Sidebar Tokens

Eight `--sidebar-*` tokens power the shadcn `Sidebar` component. Do not use them as general color tokens outside of sidebar contexts.

| Token | Purpose |
|-------|---------|
| `--sidebar` | Sidebar panel background |
| `--sidebar-foreground` | Sidebar text |
| `--sidebar-primary` | Active nav item background |
| `--sidebar-primary-foreground` | Active nav item text |
| `--sidebar-accent` | Hover state background |
| `--sidebar-accent-foreground` | Hover state text |
| `--sidebar-border` | Sidebar border / divider |
| `--sidebar-ring` | Focus ring inside sidebar |

For page-level layouts that happen to include a sidebar, use the standard `--background`, `--border`, etc. tokens — not `--sidebar-*` unless you are styling the shadcn `Sidebar` component. Exact OKLCH values are in [`tokens/colors.css`](tokens/colors.css).

### Tailwind v4 @theme Block

`tokens/colors.css` includes a commented-out `@theme inline` block (Section 3 of the file). Copy this into your project's root CSS file when using **Tailwind v4** — it maps all CSS variables to Tailwind color utilities (`bg-primary`, `text-muted-foreground`, `border-border`, etc.).

**Note:** The block is commented out because it is framework-specific. Tailwind v3 projects use the `tailwind.config.js` `theme.extend.colors` approach instead.

---

## 5. Animation & Motion

Foundation: **GSAP v3**. All presets in [`animations/presets.js`](animations/presets.js).

### Durations

| Token | Value | Use |
|-------|-------|-----|
| `instant` | `100ms` | Active/pressed states |
| `fast` | `150ms` | Hover, toggles, tooltips |
| `normal` | `300ms` | Modals, dropdowns, fades |
| `slow` | `500ms` | Page sections, large reveals |
| `slower` | `700ms` | Staggered sequences |
| `slowest` | `1000ms` | Hero/cinematic, logo reveals |

> **Note on 400ms:** The `slideIn*` entrance presets use 400ms (and `slideOut*` exit presets use 300ms). These are intentional intermediate values hardcoded in `animations/presets.js` — they do not map to a named duration token. When referencing these presets' timing, write `400ms` explicitly. All other named tokens above match [`tokens/motion.yaml`](tokens/motion.yaml) exactly.

### Easings

| Name | GSAP | CSS | Use |
|------|------|-----|-----|
| `default` / `out` | `power2.out` | `cubic-bezier(0.25, 0.46, 0.45, 0.94)` | Entrances, general UI |
| `in` | `power2.in` | `cubic-bezier(0.55, 0.06, 0.68, 0.19)` | Exits |
| `in_out` | `power2.inOut` | `cubic-bezier(0.45, 0.05, 0.55, 0.95)` | Layout shifts |
| `overshoot` | `back.out(1.7)` | `cubic-bezier(0.34, 1.56, 0.64, 1)` | Modals, playful bounces |
| `spring` | `elastic.out(1, 0.3)` | GSAP only | Springy interactions |
| `bounce` | `bounce.out` | GSAP only | Bounce landings |

### Entrance Presets

| Preset | From → To | Duration | Easing |
|--------|----------|----------|--------|
| `fadeIn` | `opacity: 0 → 1` | 300ms | `power2.out` |
| `slideInUp` | `y: 24, opacity: 0 → 0, 1` | 400ms | `power2.out` |
| `slideInDown` | `y: -24, opacity: 0 → 0, 1` | 400ms | `power2.out` |
| `slideInLeft` | `x: -24, opacity: 0 → 0, 1` | 400ms | `power2.out` |
| `slideInRight` | `x: 24, opacity: 0 → 0, 1` | 400ms | `power2.out` |
| `scaleIn` | `scale: 0.95, opacity: 0 → 1, 1` | 300ms | `back.out(1.7)` |
| `expandIn` | `scaleY: 0, opacity: 0 → 1, 1` | 300ms | `power2.out` |

### Exit Presets

| Preset | From → To | Duration | Easing |
|--------|----------|----------|--------|
| `fadeOut` | `opacity: 1 → 0` | 200ms | `power2.in` |
| `slideOutUp` | `y: 0 → -24, opacity: 0` | 300ms | `power2.in` |
| `slideOutDown` | `y: 0 → 24, opacity: 0` | 300ms | `power2.in` |
| `slideOutLeft` | `x: 0 → -24, opacity: 0` | 300ms | `power2.in` |
| `slideOutRight` | `x: 0 → 24, opacity: 0` | 300ms | `power2.in` |
| `scaleOut` | `scale: 1 → 0.95, opacity: 0` | 200ms | `power2.in` |

### Hover Presets

| Preset | Effect | Duration |
|--------|--------|----------|
| `lift` | `y: -4` | 200ms |
| `press` | `scale: 0.97` | 100ms |
| `glow` | Brand-colored box-shadow | 200ms |

### CSS Transitions vs. GSAP

**Use CSS transitions** (`animations/transitions.css`) for:
- Simple, reversible hover/focus/active states driven by CSS pseudo-classes
- Effects limited to `transform`, `opacity`, or `box-shadow`
- Anything that does not require sequencing, timelines, or scroll triggers

**Use GSAP** (`animations/presets.js`) for:
- Component mount/unmount (Dialog, Sheet, Toast, Popover)
- Multi-step sequences or timelines (logo reveal, hero entrance)
- Scroll-triggered animations
- Anything requiring JS callbacks, dynamic values, or `ScrollTrigger`

#### CSS Transition Utility Classes

Import `animations/transitions.css` into your global stylesheet:

| Class | Effect | Duration |
|-------|--------|----------|
| `.transition-instant` | Sets `transition-duration` | 100ms |
| `.transition-fast` | Sets `transition-duration` | 150ms |
| `.transition-normal` | Sets `transition-duration` | 300ms |
| `.transition-slow` | Sets `transition-duration` | 500ms |
| `.hover-lift` | `translateY(-4px)` + `shadow-md` on `:hover` | 200ms |
| `.hover-press` | `scale(0.97)` on `:active` | 100ms |
| `.hover-fade` | `opacity: 0.8` on `:hover` | 150ms |
| `.focus-ring` | `box-shadow` ring via `var(--ring)` on `:focus-visible` | 150ms |

All duration utilities apply `cubic-bezier(0.25, 0.46, 0.45, 0.94)` — the same easing as `power2.out`. The `@media (prefers-reduced-motion: reduce)` block in the file sets all durations to `0ms` and removes all transforms.

```html
<!-- Simple card hover → CSS class, no GSAP needed -->
<div class="hover-lift transition-normal">Card content</div>

<!-- Dialog open/close → GSAP preset -->
```

### Scroll-Triggered Presets

| Preset | Trigger | Effect | Scrub |
|--------|---------|--------|-------|
| `revealUp` | `top 85%` | `y: 40 → 0, fade in` | No |
| `revealLeft` | `top 85%` | `x: -40 → 0, fade in` | No |
| `revealRight` | `top 85%` | `x: 40 → 0, fade in` | No |
| `parallax` | `top bottom → bottom top` | `yPercent: -15` | Yes |
| `staggerReveal` | `top 85%` | Stagger `0.08s`, `y: 30, fade in` | No |

**`pinSection(gsap, trigger, pinTarget, options)`** — Pins `pinTarget` in place while the user scrolls through `trigger`. Returns `null` under reduced motion (no pin applied). Use for sticky image / sticky sidebar layouts.

```js
import { pinSection } from "@/design-system/animations/scroll-triggers";
// Pin the sidebar image while the right column scrolls past
pinSection(gsap, ".case-study-section", ".case-study-image");
```

### Reduced Motion

Every animation must respect `prefers-reduced-motion: reduce`. This is an accessibility requirement.

#### GSAP — use `applyPreset()` or check manually

```js
// Option 1 (recommended) — handles reduced motion automatically
import { applyPreset } from "@/design-system/animations/presets";
applyPreset(gsap, ".dialog-content", "scaleIn");

// Option 2 — manual check when writing raw gsap.fromTo()
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const duration = reducedMotion ? 0 : 0.3;
gsap.fromTo(el, { opacity: 0 }, { opacity: 1, duration });
```

#### ScrollTrigger — handled internally

All factory functions in `animations/scroll-triggers.js` check reduced motion internally:
- `revealUp()`, `staggerReveal()` — call `gsap.set()` to make elements instantly visible; no scroll effect applied.
- `parallax()` — returns `null`. Element stays in its natural position.
- `pinSection()` — returns `null`. No pin is applied.

You do not need to guard calls to these factory functions — they self-manage.

#### CSS — already handled

All classes in `animations/transitions.css` include a `@media (prefers-reduced-motion: reduce)` block that sets `transition-duration: 0ms` and removes all transforms. No extra work needed.

#### Rules

1. Never use raw `gsap.to()` / `gsap.from()` without a duration guard. Use `applyPreset()` or check `window.matchMedia("(prefers-reduced-motion: reduce)").matches` directly.
2. Never hand-roll scrubbing animations without a reduced-motion guard. Use `parallax()`.
3. Opacity-only fades are permissible at ≤150ms even under reduced motion. All translate and scale transforms must use `duration: 0`.

---

### Logo Animation

One wordmark — **Sebastian Nause-Blüml** — set in Tablet Gothic, with light/dark treatments and an animated GSAP reveal.
Full spec and CSS classes: [`assets/logos/README.md`](assets/logos/README.md)

#### Sebastian Nause-Blüml Wordmark
Plain text wordmark — no border, no background, no asterisk. Navy text on light surfaces; near-white on dark.

| Property | Light | Dark |
|----------|-------|------|
| Text | `var(--brand-highlight-navy)` (`#0E1233`) | `var(--brand-highlight-light)` (`#FFFDFD`) |
| Font | Tablet Gothic 700, `-0.02em` | same |
| Default size | scales with `font-size` (e.g. 48 / 28 / 18px) | same |

Animation — character stagger reveal (~0.6s):
1. Split the wordmark into per-character spans (`.logo-char`).
2. Characters stagger from left: `opacity 0→1`, `blur 6px→0`, `x -16→0`, `y 8→0`, `power2.out`, 400ms, 0.04s stagger.
3. Optional subtle text-shadow glow pulse on settle.

Generic icon+wordmark factory function: `createLogoReveal(gsap, options)` in `animations/presets.js`.
- Reduced motion: instant set, no animation.

**Full motion spec:** [`tokens/motion.yaml`](tokens/motion.yaml)
**ScrollTrigger patterns:** [`animations/scroll-triggers.js`](animations/scroll-triggers.js)
**CSS-only transitions:** [`animations/transitions.css`](animations/transitions.css)

---

## 6. Component Customizations

> If a component is not listed here, use it exactly as shadcn provides.

### radix-sera Style Notes

radix-sera is a clean **neutral** style (shadcn preset `b1oVyysq`, via shadcn/create). We apply a **very subtle** corner radius (`0.125rem`) on top — the preset itself ships `0` (sharp).

Key characteristics:
- **Border radius**: Very subtle (`--radius: 0.125rem`) — the preset ships `0`; we soften it. Corners are barely rounded.
- **Base color**: neutral — achromatic grays (OKLCH chroma `0`), no blue tint.
- **Accent**: high-contrast / inverted — near-black on light surfaces, near-white on dark.
- **Borders**: cards/dialogs use a 1px `--border`; dark mode borders/inputs use white at 10–15% opacity.
- **Aesthetic**: clean, minimal, high-contrast.

> Spacing stays generous per our [spacing tokens](tokens/spacing.yaml) — the additive layer is unchanged. radix-sera swaps color and radius, not our spacing scale, typography (Tablet Gothic / Lora), or icons (Hugeicons).

With `--radius: 0.125rem`, shadcn's radius utilities (`rounded-sm` → `rounded-xl`) resolve from `--radius` to small, subtle values. Avatars remain circular (`rounded-full`, a geometric circle, not `--radius`-derived).

| Component | radix-sera Radius |
|-----------|-------------------|
| Button, Input, Select, Badge | subtle (`var(--radius)` ≈ 2px) |
| Card, Card with Image, Chart shell | subtle + `overflow: hidden` where clipping an image |
| Dialog, Accordion, Textarea | subtle |
| Avatar | `rounded-full` (circular) |

### Animation Assignments

| Component | Entrance | Exit | Hover |
|-----------|----------|------|-------|
| `Dialog` / `AlertDialog` | `scaleIn` | `scaleOut` | — |
| `Sheet` (left) | `slideInLeft` | `slideOutLeft` | — |
| `Sheet` (right) | `slideInRight` | `slideOutRight` | — |
| `DropdownMenu` | `slideInDown` | `fadeOut` | — |
| `Popover` | `scaleIn` | `fadeOut` | — |
| `Tooltip` | `fadeIn` (fast) | `fadeOut` (fast) | — |
| `Toast` | `slideInRight` | `slideOutUp` | — |
| `Accordion` | `expandIn` | reverse `expandIn` | — |
| `Tabs` (panel) | `fadeIn` (fast) | — | — |
| `NavigationMenu` | `fadeIn` | — | — |
| `Card` (interactive) | — | — | `hover-lift` (CSS class) |
| `Button` | — | — | `hover-press` (CSS class) |

### Style Overrides

| Component | What Changes | Value |
|-----------|-------------|-------|
| `Button` | Default variant | `default` — frosted `--brand-highlight-light` at 50% (light) / 10% (dark). Use unless context requires a specific variant. |
| `Button` | Hover transition | `150ms ease-out` |
| `Button` | Active state | `scale(0.97)` press effect |
| `Card` | Default shadow | `shadow-sm` |
| `Card` (interactive) | Hover | `shadow-md` + `hover-lift` |
| `Input` | Focus ring | `ring-2 ring-offset-2 ring-ring` |
| `Badge` (brand) | Brand variant | `--brand-highlight-*` (only when specified) |

### Chart

shadcn/ui includes a `Chart` component backed by [Recharts](https://recharts.org/). Use the five semantic chart color tokens (`--chart-1` through `--chart-5`) defined in the radix-sera (neutral) theme.

| Setting | Value |
|---------|-------|
| Library | Recharts (via `npx shadcn@latest add chart`) |
| Container | card shell — `var(--radius)` (`ring-1 ring-foreground/10`) |
| Padding | `1.5rem` (p-6) |
| Color tokens | `--chart-1`, `--chart-2`, `--chart-3`, `--chart-4`, `--chart-5` |
| Grid lines | `var(--border)` — thin, 1px |
| Axis text | `var(--muted-foreground)` at `0.75rem` |
| Tooltip | Same card style: subtle, `shadow-md`, `bg-card` |
| Legend | Below chart, `0.75rem` text, dot (8px, subtle) + label |
| Border radius (bars) | `var(--radius)` — subtle top corners |

**Rules:**
1. Always use `--chart-*` tokens — never hardcode colors or use brand colors in charts.
2. Wrap in the same radix-sera card shell (subtle radius + ring) for visual consistency.
3. Include a chart header (title + optional description) and a legend below the chart body.
4. Keep grid lines subtle — `var(--border)` at 1px. No heavy visual chrome.
5. Tooltip follows the radix-sera card aesthetic — subtly rounded, subtle shadow, card background.

#### Chart Color Token Reference

| Token | Light & Dark | Data Series Role |
|-------|--------------|-----------------|
| `--chart-1` | Light gray `oklch(0.87 0 0)` | Primary / first series |
| `--chart-2` | Mid gray `oklch(0.556 0 0)` | Secondary series |
| `--chart-3` | Gray `oklch(0.439 0 0)` | Tertiary series |
| `--chart-4` | Dark gray `oklch(0.371 0 0)` | Quaternary series |
| `--chart-5` | Darkest gray `oklch(0.269 0 0)` | Quinary series |

radix-sera charts are a **monochrome gray ramp** (same values in light and dark) — light → dark across the five series. For categorical data that needs hue, a brand offset accent may be used deliberately (see §3), but the default is grayscale.

**Assignment rule:** Assign tokens by series order — `--chart-1` for the first data series, `--chart-2` for the second, and so on. Never skip a token or assign by preference. Exact OKLCH values are in [`tokens/colors.css`](tokens/colors.css).

### Card with Image

An image-top variant of the standard Card. The image area sits flush with the card's top edge, with content padded below.

| Setting | Value |
|---------|-------|
| Container | subtle + `overflow: hidden` + `ring-1 ring-foreground/10` |
| Image area | `aspect-ratio: 16/9` (default), `bg-muted` placeholder |
| Image fit | `object-cover` on `<img>`, fills the area without distortion |
| Body padding | `1.25rem 1.5rem 1.5rem` — slightly tighter top to close the gap to the image |
| Interactive | Same `hover-lift` + `shadow-md` escalation as standard Card |

**Rules:**
1. Default aspect ratio is `16:9`. Override per-card with `4:3` or `1:1` where appropriate.
2. The image area must always have a `bg-muted` fallback visible while loading or if the image fails.
3. `overflow: hidden` on the container ensures the image respects the card's border-radius — do not add border-radius to the image element itself.
4. Body spacing follows standard card padding, not the image area.

### Field (Form Field)

A wrapper pattern that composes label + input + description + error message into a consistent form field. This is not a shadcn component — it is a thin layout wrapper.

| Setting | Value |
|---------|-------|
| Layout | `flex-col`, `gap: 0.375rem` (6px) between elements |
| Label | `0.875rem`, weight `600`, `var(--foreground)` |
| Description | `0.8rem`, `var(--muted-foreground)` — below input |
| Error | `0.8rem`, weight `500`, `var(--destructive)` — replaces description |
| Error ring | `ring-2` using `--destructive` at 25% opacity on the input |
| Select | Subtle, `bg-input/30`, chevron via inline SVG `background-image` |
| Textarea | Subtle, `bg-input/30`, `min-height: 80px`, `resize: vertical` |

**Rules:**
1. Every input in a form must be wrapped in a Field. Bare inputs without labels are not allowed.
2. Description text goes below the input, not between label and input.
3. Error state replaces the description — never show both simultaneously.
4. Select uses the same subtle styling as Input. Textarea is also subtle (with a taller min-height and vertical resize).
5. Use `htmlFor` / `id` to link label to input for accessibility.

**Full spec:** [`components/shadcn-customizations.yaml`](components/shadcn-customizations.yaml)

---

## 7. Spacing

Foundation: **4px grid** (0.25rem). Generous spacing is our convention — when in doubt, size up.

### Base Scale

| Token | rem | px | Tailwind |
|-------|-----|----|----------|
| `0` | `0` | 0 | `0` |
| `0.5` | `0.125rem` | 2 | `0.5` |
| `1` | `0.25rem` | 4 | `1` |
| `1.5` | `0.375rem` | 6 | `1.5` |
| `2` | `0.5rem` | 8 | `2` |
| `3` | `0.75rem` | 12 | `3` |
| `4` | `1rem` | 16 | `4` |
| `5` | `1.25rem` | 20 | `5` |
| `6` | `1.5rem` | 24 | `6` |
| `8` | `2rem` | 32 | `8` |
| `10` | `2.5rem` | 40 | `10` |
| `12` | `3rem` | 48 | `12` |
| `16` | `4rem` | 64 | `16` |
| `20` | `5rem` | 80 | `20` |
| `24` | `6rem` | 96 | `24` |
| `32` | `8rem` | 128 | `32` |

### Semantic Tokens

| Token | Value | Tailwind | Use |
|-------|-------|----------|-----|
| `inline-xs` | 4px | `1` | Icon-to-label gap |
| `inline-sm` | 8px | `2` | Button icon gap, badge padding |
| `inline-md` | 12px | `3` | Nav link gap, input group spacing |
| `component-xs` | 6px | `1.5` | Small button, compact badge |
| `component-sm` | 10px | `2.5` | Button/input vertical padding |
| `component-md` | 16px | `4` | Card padding (compact), dropdown items |
| `component-lg` | 24px | `6` | Card padding (default), dialog |
| `component-xl` | 32px | `8` | Large dialog/sheet, hero card |
| `gap-xs` | 8px | `2` | Tight list items, badge groups |
| `gap-sm` | 12px | `3` | Form fields, compact card grids |
| `gap-md` | 16px | `4` | Default card grid, list gap |
| `gap-lg` | 24px | `6` | Section content, generous card grids |
| `gap-xl` | 32px | `8` | Major content block gap |
| `section-sm` | 48px | `12` | Compact section margin |
| `section-md` | 64px | `16` | Default section break |
| `section-lg` | 96px | `24` | Major page section separation |
| `section-xl` | 128px | `32` | Hero / footer breathing room |
| `page-gutter` | 24px | `6` | Page horizontal padding (mobile) |
| `page-gutter-lg` | 32px | `8` | Page horizontal padding (desktop) |
| `page-max-width` | 1100px | `max-w-6xl` | Maximum content width |

### Component Spacing

| Component | Padding | Gap / Notes |
|-----------|---------|-------------|
| **Button** | `0.625rem 1.25rem` | Icon gap: `0.5rem` |
| **Button sm** | `0.375rem 1rem` | — |
| **Button lg** | `0.875rem 2rem` | — |
| **Input** | `0.625rem 1.25rem` | Label gap: `0.5rem` |
| **Card** | `1.5rem` (p-6) | Internal gap: `1rem` |
| **Dialog** | `2rem` (p-8) | Action gap: `0.75rem` |
| **Sheet** | `1.5rem` (p-6) | — |
| **Dropdown** | `0.375rem` chrome | Item: `0.5rem 0.75rem` |
| **Toast** | `1rem 1.25rem` | — |
| **Accordion** | Trigger: `1rem 0.75rem` | Content: `1rem` |
| **Badge** | `0.2rem 0.625rem` | — |
| **Tabs** | Trigger: `0.5rem 0.875rem` | List gap: `0.25rem` |
| **Chart** | `1.5rem` (p-6) | Header-to-body: `1rem`, legend border-top: `0.75rem` |
| **Card (image)** | Body: `1.25rem 1.5rem 1.5rem` | Image: flush (no padding) |
| **Field** | — | Element gap: `0.375rem` |
| **Textarea** | `0.75rem 1.25rem` | Min-height: `80px` |

### Guidelines

1. **4px grid.** All spacing must be a multiple of 4px (0.25rem).
2. **Generous by default.** Cards get `p-6` not `p-4`. Sections get `mb-24` not `mb-16`.
3. **Use semantic tokens.** Prefer `component-lg` / `gap-md` / `section-lg` over raw values.
4. **Gap over margin.** Use flexbox/grid `gap` for layout spacing, not margin.
5. **Don't shrink on mobile.** Component padding stays fixed. Only `page-gutter` and section spacing may compress by one step under 640px.
6. **44px touch targets.** Interactive elements must be at least 44×44px. Use padding or `min-height`/`min-width` to reach this.
7. **No arbitrary values.** Never use off-grid values like `0.3rem` or `7px`.

**Full spec:** [`tokens/spacing.yaml`](tokens/spacing.yaml)

---

## 8. Responsive Design

Mobile-first. All default CSS targets mobile screens. Override upward with Tailwind `md:` and `lg:` prefixes.

### Breakpoint Scale

Aligned with Tailwind CSS v4 defaults:

| Token | Min-width | Tailwind | Use |
|-------|-----------|----------|-----|
| `mobile` | 0px | (default) | Base styles — all CSS starts here |
| `sm` | 640px | `sm:` | Large phones landscape — rarely needed |
| `md` | 768px | `md:` | **Primary breakpoint** — tablets / small laptops |
| `lg` | 1024px | `lg:` | Desktop — full multi-column layouts |
| `xl` | 1280px | `xl:` | Wide desktop — optional refinement |

**Primary split: `md:` (768px).** This is where layout shifts from single-column to multi-column.

### Container

| Property | Value | Notes |
|----------|-------|-------|
| Max width | `1100px` | `page-max-width` from spacing tokens |
| Gutter (mobile) | `1.5rem` (24px) | `page-gutter` — below 768px |
| Gutter (desktop) | `2rem` (32px) | `page-gutter-lg` — 768px and above |
| Centering | `margin-inline: auto` | Standard block centering |

```css
.container {
  width: 100%;
  max-width: 1100px;
  margin-inline: auto;
  padding-inline: 1.5rem;      /* page-gutter */
}
@media (min-width: 768px) {
  .container {
    padding-inline: 2rem;      /* page-gutter-lg */
  }
}
```

### Layout Patterns

**Card grid** (default content layout):

| Breakpoint | Columns | Tailwind |
|------------|---------|----------|
| Mobile (default) | 1 | `grid grid-cols-1` |
| `md:` (768px) | 2 | `md:grid-cols-2` |
| `lg:` (1024px) | 3 | `lg:grid-cols-3` |

**Sidebar layout**:

| Breakpoint | Behavior |
|------------|----------|
| Mobile (default) | Sidebar hidden — use `Sheet` (mobile nav drawer) to reveal |
| `md:` (768px) | Side-by-side — sidebar 280px fixed, content fills remaining width |

**Mobile sidebar pattern:** Use a shadcn `Sheet` component (entrance: `slideInLeft`, exit: `slideOutLeft`) triggered by a hamburger button. Sheet width: `min(280px, calc(100vw - 3rem))`. Do not stack the sidebar below content — it pushes critical content below the fold.

### Typography

Use CSS `clamp()` for fluid headline scaling. Do **not** set different `font-size` values at different breakpoints.

| Element | Value | Min → Max |
|---------|-------|-----------|
| `h0` | `clamp(3.5rem, 8vw, 6rem)` | 56px → 96px |
| `h1` | `clamp(2rem, 4vw, 2.75rem)` | 32px → 44px |
| `h2` | `clamp(1.5rem, 3vw, 1.75rem)` | 24px → 28px |
| Body | `1rem` (fixed) | 16px |

```css
/* ✅ Correct — fluid scaling */
.h0 { font-size: clamp(3.5rem, 8vw, 6rem); }
h1  { font-size: clamp(2rem, 4vw, 2.75rem); }
h2  { font-size: clamp(1.5rem, 3vw, 1.75rem); }

/* ❌ Wrong — breakpoint-based sizing */
h1 { font-size: 2rem; }
@media (min-width: 768px) { h1 { font-size: 3rem; } }
```

Body text (`1rem` / 16px) stays fixed across all breakpoints.

### What Changes vs. What Stays Fixed

| Element | Mobile → Desktop | Changes? |
|---------|------------------|----------|
| Component padding (buttons, cards, inputs) | Same | **No** — stays fixed |
| Page gutter | 1.5rem → 2rem | **Yes** — at `md:` |
| Section spacing | May compress one step | **Yes** — below `md:` |
| Grid columns | 1 → 2 → 3 | **Yes** — at `md:` and `lg:` |
| Typography (headlines) | Fluid via `clamp()` | **Fluid** — no breakpoints |
| Typography (body) | 1rem fixed | **No** |
| Touch targets | 44px minimum | **No** — same everywhere |

### Mobile Compaction Rules

Below `md:` (768px), layout-level spacing compresses to keep content tight on small screens. **Component-level spacing never changes.**

#### Section Spacing (below 768px)

Each section spacing token drops one step:

| Token | Desktop | Mobile (< 768px) | Tailwind |
|-------|---------|-------------------|----------|
| `section-xl` | 128px (`py-32`) | 96px (`py-24`) | `py-24 md:py-32` |
| `section-lg` | 96px (`py-24`) | 64px (`py-16`) | `py-16 md:py-24` |
| `section-md` | 64px (`py-16`) | 48px (`py-12`) | `py-12 md:py-16` |
| `section-sm` | 48px (`py-12`) | 32px (`py-8`) | `py-8 md:py-12` |

```css
/* ✅ Section spacing compresses on mobile */
.section { padding-block: 3rem; }                /* 48px — mobile */
@media (min-width: 768px) { .section { padding-block: 4rem; } }  /* 64px — desktop */

/* ❌ Wrong — component padding does NOT compress */
.card { padding: 1rem; }
@media (min-width: 768px) { .card { padding: 1.5rem; } }  /* Never do this */
```

#### Gap Scaling (below 768px)

Large layout gaps (`gap-lg` and above) may compress one step. Small/medium gaps stay fixed.

| Token | Desktop | Mobile (< 768px) | Notes |
|-------|---------|-------------------|-------|
| `gap-xl` | 32px (`gap-8`) | 24px (`gap-6`) | Major content block gap |
| `gap-lg` | 24px (`gap-6`) | 16px (`gap-4`) | Section content, card grids |
| `gap-md` | 16px (`gap-4`) | 16px (`gap-4`) | **Fixed** — default grid gap |
| `gap-sm` | 12px (`gap-3`) | 12px (`gap-3`) | **Fixed** |
| `gap-xs` | 8px (`gap-2`) | 8px (`gap-2`) | **Fixed** |

#### What Compresses vs. What Stays Fixed

| Element | Compresses on mobile? | Rule |
|---------|----------------------|------|
| Section spacing (`section-*`) | **Yes** — one step down | `section-lg` 96px → 64px, etc. |
| Layout gaps (`gap-lg`, `gap-xl`) | **Yes** — one step down | `gap-lg` 24px → 16px, etc. |
| Page gutter | **Yes** — at `md:` | 24px → 32px |
| Grid columns | **Yes** — at `md:` and `lg:` | 1 → 2 → 3 |
| Component padding (cards, buttons, inputs) | **No** — fixed | Cards stay `p-6`, buttons keep their padding |
| Component gaps (`gap-xs`, `gap-sm`, `gap-md`) | **No** — fixed | Form field gap stays `gap-3`, card internal gap stays `gap-4` |
| Border radius | **No** — fixed | `--radius: 0.125rem` everywhere |
| Touch targets | **No** — fixed | 44px minimum everywhere |

### Guidelines

1. **Mobile-first CSS.** Default styles target mobile. Override upward with `md:` and `lg:`. Never write desktop-first CSS.
2. **Layout shifts at `md:`.** Single-column → multi-column. Sidebars appear. Navigation expands.
3. **Fluid typography.** Use `clamp()` for headlines. No breakpoint-based `font-size` changes.
4. **Fixed component padding.** Buttons, cards, inputs keep the same padding at every screen size.
5. **Page gutter widens at `md:`.** `1.5rem` → `2rem`.
6. **Section spacing compresses below `md:`.** Section margins drop one scale step. Component padding stays fixed.
7. **Layout gaps compress below `md:`.** `gap-lg` and `gap-xl` drop one step. Smaller gaps (`gap-xs` through `gap-md`) stay fixed.
8. **Standard grid: 1 → 2 → 3 columns.** `grid-cols-1` → `md:grid-cols-2` → `lg:grid-cols-3`.
9. **Restructure, don't hide.** If content matters on desktop, show it on mobile too. Change layout (stack, reorder), not visibility.
10. **Prevent mobile overflow.** Wrap tables in `.table-scroll` containers. Use safe `minmax(min(Xpx, 100%), 1fr)`. Clamp overlay widths to `calc(100vw - 3rem)`. Apply global resets (`overflow-x: clip` on html, `overflow-wrap: break-word` on body). See "Mobile Content Overflow Prevention" below.
11. **No vertical content clipping.** Never use `height` + `overflow: hidden` on content containers. Use `min-height` so content grows. Slides/carousels must `overflow-y: auto` on mobile. Use `dvh` not `vh`. See "Vertical Content & Fixed-Height Containers" below.

### Mobile Content Overflow Prevention

Minimum supported viewport: **320px** (iPhone SE / compact Android / split-screen). All rules below ensure content remains accessible at this width.

| # | Rule | Implementation |
|---|------|----------------|
| 1 | **Minimum viewport: 320px** | All layouts must be usable at 320px. Test at this width. |
| 2 | **Wrap tables in scroll containers** | Every `<table>` gets a parent `<div>` with `overflow-x: auto`. |
| 3 | **Code blocks scroll horizontally** | `pre, .code-block { overflow-x: auto; }` |
| 4 | **Break long words** | `body { overflow-wrap: break-word; }` |
| 5 | **Safe grid minimums** | Use `minmax(min(Xpx, 100%), 1fr)` — not `minmax(Xpx, 1fr)`. Max safe at 320px: **272px** (320 − 2 × 24px gutter). |
| 6 | **Contain media** | `img, video, svg, canvas, iframe { max-width: 100%; height: auto; }` |
| 7 | **Clamp overlay widths** | Tooltips, toasts, popovers, dropdowns: `max-width: calc(100vw - 3rem)`. |
| 8 | **Collapse inline grids** | Multi-column inline grids → single-column below `sm` (640px). |
| 9 | **Block horizontal page scroll** | `html { overflow-x: clip; }` — safety net (use `clip`, not `hidden`, to preserve `position: sticky`). |

Add this CSS to every project's global stylesheet:

```css
/* Mobile overflow prevention — global resets */
html { overflow-x: clip; }
body { overflow-wrap: break-word; }
img, video, svg, canvas, iframe { max-width: 100%; height: auto; }
pre { overflow-x: auto; }
.table-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
```

Safe grid `minmax()` pattern:

```css
/* ✅ Safe — collapses to 100% on narrow screens */
grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 1fr));

/* ❌ Unsafe — overflows at 320px viewport when min > 272px */
grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
```

**Full spec:** [`tokens/breakpoints.yaml`](tokens/breakpoints.yaml) → `overflow_prevention`

### Vertical Content & Fixed-Height Containers

Fixed-height containers (`height: 100vh` + `overflow: hidden`) are the most common cause of **vertical content clipping on mobile**. Content that fits on a desktop viewport often doesn't fit on a phone — reduced screen height, larger touch targets, and dynamic browser chrome all eat vertical space.

| # | Rule | Implementation |
|---|------|----------------|
| 1 | **`min-height` not `height`** | Never use `height: 100vh` on content containers. Use `min-height` so content can grow. `height` + `overflow: hidden` = invisible content. |
| 2 | **Slides must scroll on mobile** | Paginated/slide/carousel layouts where each slide is viewport-height must add `overflow-y: auto` on the slide container below `md:`. |
| 3 | **No `overflow: hidden` on content** | Use `overflow: hidden` only on decorative wrappers (border-radius clipping, image crops). For layout containers, use `overflow: visible` (default) or `overflow-y: auto`. |
| 4 | **`dvh` not `vh`** | `100vh` on mobile includes area behind browser chrome. Use `100dvh` (dynamic viewport height). Fallback: `min-height: 100vh; min-height: 100dvh;` |
| 5 | **Reduce density or enable scroll** | If a slide fits 3 cards on desktop but only 2 on mobile, let the content scroll within the slide or show fewer items per slide. Never clip content. |

```css
/* ✅ Section grows with content */
.hero { min-height: 100dvh; }

/* ❌ Section clips content that doesn't fit */
.hero { height: 100vh; overflow: hidden; }

/* ✅ Slide scrolls internally on mobile */
.slide { height: 100dvh; overflow-y: auto; }
@media (min-width: 768px) {
  .slide { overflow-y: visible; }
}

/* ❌ Slide clips content on mobile */
.slide { height: 100vh; overflow: hidden; }

/* ✅ dvh with vh fallback */
.full-screen {
  min-height: 100vh;   /* fallback for older browsers */
  min-height: 100dvh;  /* dynamic — accounts for browser chrome */
}
```

---

## 9. Icons

### Hugeicons

| Setting | Value |
|---------|-------|
| Library | [Hugeicons](https://hugeicons.com/) |
| Install | `npm install hugeicons-react` |
| Import | `import { IconName } from "hugeicons-react"` |
| Default Size | `20px` (matches shadcn button icon sizing) |
| Default Stroke | `1.5` (fallback — see stroke-weight rules below) |

Use Hugeicons for all icons in the UI. Fallback to Lucide only if a specific icon is not available in Hugeicons.

#### Svelte Projects

Use the official Svelte package instead of `hugeicons-react`:

| Setting | Value |
|---------|-------|
| Install | `npm install @hugeicons/svelte` |
| Import | `import { IconName } from "@hugeicons/svelte"` |

All icon names, sizes, stroke weights, and color rules from this section apply equally to the Svelte package.

### Icon Color & Background Guide

> **Icons follow the same "minimal color" principle as everything else.**
> Default to neutral. Only add color when it serves a clear purpose.

#### Contexts

| Context | Icon Color | Background | Size | Examples |
|---------|-----------|------------|------|----------|
| **Inline / toolbar** | `currentColor` (inherits `--foreground`) | None (transparent) | 18–20px | App bar actions, nav icons, close buttons |
| **Quick action tile** | `currentColor` (inherits `--foreground`) | `color-mix(in srgb, var(--muted-foreground) 10%, transparent)` | 18px | Feature grid tiles (Add, Schedule, Focus, Reports) |
| **Primary action (FAB)** | `currentColor` (inherits `--primary-foreground`) | `var(--primary)` solid | 20–22px | Floating action button |
| **Navigation (bottom bar)** | `currentColor` (inherits parent color) | None | 20px | Bottom tab bar icons |

#### Rules

1. **One treatment per context.** All icons in the same context (e.g. a quick-action grid) must use the same color and background. Do not mix brand, primary, and neutral tints across sibling icons.
2. **`currentColor` by default.** Icons should inherit their color from the parent element, not set an explicit stroke/fill color. This ensures they adapt to light/dark mode and state changes (hover, active, disabled) automatically.
3. **Neutral backgrounds for icon containers.** When an icon sits inside a tinted container (e.g. a quick-action tile), use `--muted-foreground` at 10% opacity. Do not use brand colors or `--primary` for icon container backgrounds — keep them uniform.
4. **Brand-colored icons only by explicit design decision.** If a design marks a specific icon as brand-colored, apply brand color to the icon stroke *and* use a matching brand tint for the container (e.g. `--brand-highlight-blue` at 12% bg + `--brand-highlight-blue` stroke). But this is the exception, not the default.
5. **Consistent sizing.** Within a row or grid of icons, all icons must use the same width/height and viewBox. Don't mix 18px and 20px icons in the same context.
6. **Stroke weight by context.** The `1.5` default above is the fallback for uncategorized contexts. When a recognized context applies, it takes precedence: Inline / toolbar — `1.5` standard, `1.75` emphasized. Quick-action tile — `2`. FAB — `2.5`. Navigation bar — `1.5`. Do not mix weights within a single context.

#### Dark Mode

Icons adapt automatically when using `currentColor` — no additional work required. But follow these rules to avoid breakage:

| Do | Don't |
|----|-------|
| `stroke="currentColor"` | `stroke="#333"` or `stroke="black"` |
| `fill="currentColor"` (for filled icons) | `fill="#000"` or `fill="rgb(51,51,51)"` |
| Container bg via `color-mix()` with semantic tokens | Container bg with hardcoded hex/rgb values |
| Active nav: `color: var(--foreground)` | Active nav: `color: #1a1a1a` |
| Inactive nav: `color: var(--muted-foreground)` | Inactive nav: `color: #888` or `color: gray` |

**Why `currentColor` works in dark mode:**
- `--foreground` flips from near-black (`oklch(0.13…)`) to near-white (`oklch(0.985…)`)
- `--muted-foreground` flips from mid-gray to lighter gray
- `color-mix()` containers using these tokens automatically adjust their tint
- Result: zero dark-mode-specific icon CSS needed

**Common dark mode icon bugs:**
1. Hardcoded `stroke="#333"` — invisible on dark backgrounds. Fix: use `currentColor`.
2. Hardcoded container `background: rgba(0,0,0,0.1)` — invisible in dark mode. Fix: use `color-mix(in srgb, var(--muted-foreground) 10%, transparent)`.
3. Brand highlight icons — `--brand-highlight-navy` (#0E1233) and `--brand-offset-blue` are the same/similar in both modes, so they remain visible on both surfaces by design. No fix needed.

---

## 10. Assets & Logos

### Required Logo Variants

| Variant | Pattern | Description |
|---------|---------|-------------|
| Primary | `logo-primary.*` | Full-color, default use |
| Mono Light | `logo-mono-light.*` | White for dark backgrounds |
| Mono Dark | `logo-mono-dark.*` | Dark for light backgrounds |
| Icon Only | `logo-icon.*` | Symbol without wordmark |
| Animated | `createLogoReveal()` | GSAP timeline (not a file) |

### Required Sizes

| Format | Sizes | Location |
|--------|-------|----------|
| SVG | Scalable | `assets/logos/svg/` |
| PNG | 16, 32, 64, 128, 256, 512px | `assets/logos/png/{size}/` |
| Favicon | `.ico` (16+32), apple-touch (180) | `assets/logos/icons/` |
| OG Image | 1200×630 | `assets/logos/icons/og-image.png` |
| PWA | 192, 512 | `assets/logos/icons/` |

**Full guidelines:** [`assets/logos/README.md`](assets/logos/README.md)

---

## 11. Images

Rules for every image type used across the design system — hero, section/editorial, card cover, avatar, and overlay compositions.

---

### CSS Utility Classes

| Class | Applied to | Key properties |
|---|---|---|
| `.img-hero` | `<img>` directly | `height:60dvh` · `object-fit:cover` · `object-position:28% center` |
| `.img-fill` | `<img>` inside sized container | `width:100%` · `height:100%` · `object-fit:cover` |
| `.img-ar` | Container `<div>` | `aspect-ratio:var(--ar,16/9)` · `overflow:hidden` |
| `.img-avatar` | Container `<div>` | `border-radius:50%` · `overflow:hidden` · `display:flex` |
| `.img-avatar-{xl\|lg\|md\|sm\|xs}` | Same as `.img-avatar` | 64 / 48 / 36 / 28 / 20px |
| `.img-avatar-initials` | `<span>` inside `.img-avatar` | Tablet Gothic 600 · `var(--muted-foreground)` |
| `.img-hero-wrap` | Container `<div>` | `height:60dvh` · `position:relative` · `overflow:hidden` |
| `.img-hero-scrim` | `<div>` inside `.img-hero-wrap` | Black RGBA gradient `to top` |
| `.img-hero-content` | `<div>` inside `.img-hero-wrap` | `position:absolute` · flex column · `justify-content:flex-end` |
| `.img-hero-headline` | `<h2>` inside `.img-hero-content` | Tablet Gothic · `clamp(1.5rem, 3.5vw, 2.75rem)` · weight 700 |
| `.img-hero-sub` | `<p>` inside `.img-hero-content` | `0.95rem` · `opacity:0.85` |
| `.img-hero-actions` | `<div>` inside `.img-hero-content` | flex · `flex-wrap:wrap` · `gap:0.75rem` |
| `.img-hero-split` | Container `<div>` | grid `1fr min(46%, 460px)` · `height:60dvh` |
| `.img-hero-split-image` | First grid child | `position:relative` · `overflow:hidden` |
| `.img-hero-split-panel` | Second grid child | `background:var(--card)` · flex column · centered |
| `.img-text-grid` | Container `<div>` | grid `1fr 1fr` · `gap:2rem` · `align-items:center` |
| `.img-text-grid-body` | `<div>` (text child) | flex column · `gap:0.75rem` |
| `.img-overlay-wrap` | Container `<div>` | `position:relative` · `overflow:hidden` |
| `.img-overlay` | `<div>` inside `.img-overlay-wrap` | Navy gradient scrim · `pointer-events:none` |
| `.img-overlay-content` | `<div>` inside `.img-overlay-wrap` | `position:absolute;bottom:0` · white text |
| `.img-figure` | `<figure>` element | `margin:0` |
| `.img-caption` | `<figcaption>` | `0.8rem` · `var(--muted-foreground)` · top border |

---

### Aspect Ratios by Image Type

| Type | Ratio | CSS | Notes |
|---|---|---|---|
| Hero / Full-bleed | Variable height | `.img-hero` · `height: 60dvh` | Height in dvh units, not a fixed ratio |
| Section / editorial | 21 : 9 | `.img-ar` · `--ar: 21/9` | Wide editorial break between sections |
| Card cover (default) | 16 : 9 | `.maia-card-image-area` | Override inline for 4:3 or 1:1 |
| Blog thumbnail | 4 : 3 | `.img-ar` · `--ar: 4/3` | Compact; good for sidebars |
| Square / product | 1 : 1 | `.img-ar` · `--ar: 1/1` | Product shots, avatar grids |
| Portrait / profile | 3 : 4 | `.img-ar` · `--ar: 3/4` | Team cards, author bios |
| Avatar | 1:1 circular | `.img-avatar.img-avatar-{size}` | 50% border-radius on container |

---

### Composition Patterns

| Pattern | CSS | When to use | Mobile |
|---|---|---|---|
| Image only | `.img-hero` / `.img-ar` | Image communicates standalone | Height compresses; ratio holds |
| Text overlay — bottom | `.img-hero-wrap` + `.img-hero-scrim` + `.img-hero-content` | Marketing heroes, editorial covers | Wrap shrinks to 40dvh; content stays bottom-anchored |
| Split panel | `.img-hero-split` | Sign-up heroes, landing CTAs, forms | Stacks: image top (35dvh) + panel below at ≤600px |
| Image + text grid | `.img-text-grid` | Feature rows, "about" sections | Single column; image first by DOM order |
| Figure + caption | `<figure>` + `.img-figure` + `.img-caption` | Articles, press, documentation | Full width; caption wraps naturally |

---

### `object-position` Focal Point System

| Value | Effect | When to use |
|---|---|---|
| `center center` | Default · geometric centre | Symmetric subjects |
| `28% center` | Left-of-centre | `hero-market.jpg` — subject occupies left third |
| `60% center` | Right-of-centre | Subject right, space left for overlay text |
| `center top` | Upper portion visible | Faces, sky-dominant landscapes |
| `center bottom` | Lower portion visible | Ground-level subjects, food dishes |

---

### Border-radius Rules

**Cardinal rule: never put `border-radius` on `<img>`. Apply it to the container with `overflow: hidden`.**

| Type | Container radius | `<img>` radius |
|---|---|---|
| Hero / full-bleed | `0` | `0` |
| Section / editorial | `var(--radius)` | `0` |
| Card cover | `1rem` via `.maia-card-image` | `0` |
| Avatar | `50%` via `.img-avatar` | `0` |

---

### `loading` and `decoding` Attributes

| Image type | `loading` | `decoding` | Reason |
|---|---|---|---|
| Hero (above fold) | `eager` | `sync` | LCP element — must load immediately |
| Section / card | `lazy` | `async` | Below fold — avoids main-thread jank |
| Avatar in header | `eager` | `async` | In viewport but small |
| Avatar in content | `lazy` | `async` | Below fold |

---

### Overlay Gradient Recipes

```css
/* Navy to-top — default brand overlay */
.img-overlay {
  background: linear-gradient(
    to top,
    var(--brand-highlight-navy) 0%,
    color-mix(in srgb, var(--brand-highlight-navy) 60%, transparent) 40%,
    transparent 75%
  );
}

/* Generic dark scrim — photo-agnostic (hero text overlay) */
.img-hero-scrim {
  background: linear-gradient(
    to top,
    rgba(0,0,0,0.72) 0%,
    rgba(0,0,0,0.32) 45%,
    transparent 80%
  );
}
```

Use **navy** when the overlay is brand-contextual (card editorial callouts).
Use **black RGBA** when the image may be any photography (hero text overlays).

---

### Responsive Behaviour

| Pattern | Desktop (≥768px) | Mobile (<768px) |
|---|---|---|
| `.img-hero` height | `60dvh` | `40dvh` |
| `.img-hero-wrap` height | `60dvh` | `40dvh` |
| `.img-hero-split` | Grid: image left + panel right | Stacks at ≤600px |
| `aspect-ratio` containers | Ratio maintained | Ratio maintained (inherently responsive) |
| `.img-text-grid` | 1:1 columns | Single column |
| Card grid | 3 columns | 1 column (`.img-card-grid`) |
| Avatar sizes | Fixed px | Fixed px — never scale with `vw` |

---

### `overflow: hidden` Rules

Always on **containers** (`.img-ar`, `.img-avatar`, `.img-overlay-wrap`, `.maia-card-image`). Never on the `<img>` itself. Never on layout or content containers that might clip shadows, focus rings, or tooltips.

---

### `maia-btn-outline` on Dark Backgrounds

The `.maia-btn-outline` class sets shape only; color is context-dependent. When placed on a dark image or scrim, override inline:

```html
<button class="maia-btn maia-btn-outline"
        style="color:#fff; box-shadow:inset 0 0 0 1.5px rgba(255,255,255,0.55);">
  Secondary CTA
</button>
```

---

## 12. File Map

| File | Purpose |
|------|---------|
| `CLAUDE.md` | LLM quick-start — read this first |
| `DESIGN-SYSTEM.md` | This file — complete specification |
| `tokens/colors.css` | Copy-paste CSS variables (shadcn Gray + brand) |
| `tokens/brand-colors.yaml` | Brand color palette with usage rules |
| `tokens/motion.yaml` | Duration, easing, stagger tokens |
| `tokens/spacing.yaml` | Spacing scale, semantic tokens, component spacing, guidelines |
| `tokens/breakpoints.yaml` | Breakpoint scale, responsive rules, container behavior, grid patterns |
| `animations/presets.js` | GSAP animation presets (entrance, exit, hover, scroll, logo) |
| `animations/scroll-triggers.js` | GSAP ScrollTrigger factory functions |
| `animations/transitions.css` | CSS-only transitions for simple interactions |
| `components/shadcn-customizations.yaml` | What we change from shadcn defaults |
| `CHANGELOG.md` | Version history — what changed and when |
| `assets/logos/README.md` | Logo variants, sizes, naming conventions |
| `docs/DECISIONS.md` | Design decision log |
