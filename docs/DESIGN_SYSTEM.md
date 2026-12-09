# SkillStitch design system — "Woven"

Single source of truth for the December 2026 redesign. Every page uses these
tokens and primitives. Do not create page-local palettes, fonts or button styles.

## Idea

SkillStitch stitches separate skills into one career. The identity is a single
thread (sage, translucent) running through ceramic arches that rise toward a
forest-green goal ring. Calm linen surfaces, bold sans headlines, a quiet
sans for everything you operate. Boldness lives in one place per page.

## Colour tokens (Tailwind names → value)

| Token | Value | Use |
| --- | --- | --- |
| `paper` | `#F7F4EF` | page background (linen) |
| `paper-soft` | `#EFEAE3` | secondary background, sidebars, wells (oat) |
| `surface` | `#FDFBF8` | raised surfaces, inputs (porcelain) |
| `ink` | `#202723` | primary text, primary buttons |
| `muted` | `#5F6863` | secondary text (AA on paper and surface) |
| `line` | `#E3DED6` | hairlines, borders |
| `line-strong` | `#D3CCC1` | input borders, dividers that must read |
| `forest` | `#234D43` | brand, primary emphasis, active states |
| `moss` | `#397065` | secondary green, links on light backgrounds |
| `sage` | `#A8C0B5` | decorative thread, charts, soft fills |
| `sage-soft` | `#E3ECE7` | selected/highlight background (was `lime`) |
| `sand` | `#DCCDBB` | warm decorative accents, chart secondary |
| `rust` | `#A3402C` | **danger / error only** (destructive actions, errors) |
| `peach` | `#F6E5DE` | danger soft background |
| `amber` (Tailwind) | `amber-50/200/800` | warnings |
| `sky` | `#2F5A73` | information |

`lime` remains as an alias of `sage-soft` for backward compatibility. Do **not**
use `rust` as a decorative accent any more (brand dots, active icons, hero
highlights). Replace decorative rust with `forest` or `moss`.

## Typography

- Display: **Manrope** bold (`font-display`, weight 700, tight tracking). No serif or italic display type.
  Used for hero headlines, page titles (`.page-title`), major section headings,
  pull statements, big numbers that are the point of a screen.
- UI: **Manrope** (`font-sans`), weights 400–700. Everything else: navigation,
  forms, buttons, tables, charts, chat, assessment content, editors.
- Scale (px): 12 · 13 · 14 · 15 (body) · 17 · 20 · 24 · 32 · 44 · 60 · 88+.
  Body copy minimum 14px in workspaces; 12px is the floor for meta text.
  Avoid `text-[9px]`/`text-[10px]` for anything a user must read.
- Never all-caps labels. `.eyebrow` is sentence case, 13px, semibold, moss.
- Do not italicise or recolour a single word in a headline.
- Line length ≤ 75ch for reading text (`max-w-prose` / `max-w-2xl`).

## Shape, depth, spacing

- Radii: 8px controls (`rounded-lg`), 12px small surfaces (`rounded-xl`),
  16px panels (`rounded-2xl`), 24–28px only for hero/marketing frames.
  Full pills only for status badges and segmented toggles.
- Shadows: `shadow-soft` (resting panel), `shadow-lift` (popovers, dialogs).
- Borders: 1px `line`. Prefer whitespace + dividers over nesting cards.
  Never put a card inside a card inside a card.
- Spacing scale: 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64 · 96.

## Shared classes (globals.css)

| Class | Purpose |
| --- | --- |
| `.page-title` | bold page H1 (30–40px) |
| `.page-description` | 15px muted lead, max 65ch |
| `.page-header` | flex row: title block left, actions right, bottom margin |
| `.eyebrow` | sentence-case small label (moss) |
| `.section-title` | 18px semibold sans section heading |
| `.primary-link` / `.secondary-link` / `.ghost-link` | link-styled buttons |
| `.section-link` | inline text action |
| `.panel` | resting surface (porcelain, line border, soft shadow, 16px) |
| `.panel-quiet` | flat well (oat bg, no shadow) |
| `.divided` | children separated by hairlines (vertical list) |
| `.icon-tile` | 40px icon square |
| `.stat` / `.stat-value` / `.stat-label` | quiet metric (no box) |
| `.status-dot` | 8px coloured dot + text label |
| `.data-table` | enterprise table (sticky head, row hover, 13px) |
| `.field` / `.field-label` / `.field-hint` / `.field-error` | form layout |
| `.chip` | small selectable tag (rounded-lg, not pill) |
| `.skeleton` | shimmer placeholder (static under reduced motion) |
| `.empty-state` | centered icon + title + text + action |
| `.callout` + `[data-tone=info|success|warning|danger]` | inline notices |

React primitives in `components/ui/*`: `Button` (`primary | secondary | soft |
ghost | danger`, sizes `sm | md | lg`), `Badge` (`neutral | good | warn | bad |
info | brand`), `Card`, `Input`, `Textarea`, `Label`, `Progress`.

## Motion

- Durations 150ms (hover), 240ms (open/close), 600ms+ only for art.
- Easing `cubic-bezier(.2,.7,.2,1)`.
- One orchestrated moment per page at most (hero art). No fade-up on every
  section. No ambient motion during assessments, practicals or editors.
- Always respect `prefers-reduced-motion` (global rule already neutralises CSS
  animation; Framer components sit under `MotionConfig reducedMotion="user"`).

## Art

`components/art/StitchArt.tsx` — SVG sculpture (ceramic arches, sage glass
thread, forest goal ring). Variants: `hero`, `portrait` (auth), `band`
(dashboard welcome / empty states). Use only: landing hero, auth aside,
dashboard welcome, onboarding intro, 404. Nowhere in assessments, editors,
admin tables or practical workspaces.

## Page character

- Marketing: generous whitespace, bold display scale, one sculpture, product vignettes
  built from real UI.
- Auth: split layout, portrait sculpture, form first on mobile.
- Learner workspaces: bold title + quiet content, information first,
  next action obvious. Few boxes.
- Assessments / practicals: distraction-free, large readable question text,
  no decorative art, clear progress.
- Staff/admin: denser, `.data-table`, filters in a toolbar row, no large display type except
  page title.

## Content rules

No invented testimonials, user counts, partner logos, salaries, demand scores
or match percentages. Use real plan names (Free, StitchUp), real prices from
`lib/subscriptionPlans.ts`, real feature names from the navigation.

## Brand

The logo is the original aperture mark (lucide `Aperture`, #bd482c) with the "SkillStitch." wordmark.

## Navigation feedback

`components/NavigationProgress.tsx` shows a 3px forest bar at the top the moment an internal link is clicked, until the next route renders. Learner routes also have a skeleton `loading.tsx`.
