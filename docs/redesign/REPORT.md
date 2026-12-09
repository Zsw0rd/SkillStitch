# SkillStitch redesign report — 9 December 2026

Design system: [`docs/DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Screenshots: `before/` (live
skillstitch.in, public pages) and `after/` (local build). Nothing was committed or deployed.

## Inventory and treatment

| Area | Routes | Treatment |
| --- | --- | --- |
| Marketing | `/` | Rebuilt: sculpture hero, 4-step journey with labelled example vignettes, tools index, Sage band, plan intro, footer |
| Pricing / billing | `/pricing`, `/checkout` | Redesigned; Razorpay flow, prices, entitlements untouched; comparison table + FAQ from existing facts |
| Legal | `/privacy`, `/terms`, `/refunds`, `/contact` | Long-form layout + on-page contents; wording unchanged |
| Auth | `/auth/login`, `signup`, `admin-login`, `forgot-password`, `reset-password`, `accept-terms` | New split frame with portrait art; forms, callouts, confirmation states |
| Demo entry | `/demo/[key]` | Restyled, both learner and staff entry kept |
| Errors | `not-found`, `error`, `(learner)/error`, `(learner)/loading` | Redesigned; skeleton loading |
| Learner core | `/dashboard`, `/onboarding`, `/careers`, `/careers/job-gap`, `/resume`, `/profile`, `/account` | Redesigned |
| Assessments | `/daily-test`, `/practice-test` | Redesigned, distraction-free, no ambient motion |
| Practicals | `/practical`, `/practical/sql`, `/practical/spreadsheet` | Redesigned as tool workspaces |
| Progress | `/progress`, `/skill-passport` | Redesigned; accessible chart fallbacks |
| Guidance | `/mentor-chat`, `/agent` | Redesigned; approvals/authorization unchanged |
| Roadmap | `/roadmap`, `/roadmap/saved` | **Selective refinement** (see below) |
| Staff | `/admin/dashboard`, `users`, `mentors`, `flagged`, `account-requests`, `mentor`, `mentor/reviews`, `mentor/chat`, `profile` | Redesigned, denser enterprise style |
| Redirect-only (no UI) | `/admin`, `/ai-insights`, `/skill-graph`, `/performance`, `/interview-prep` | Left as redirects; their anchor targets were preserved |

## Shared components introduced / updated

Tokens (`tailwind.config.ts`, `app/globals.css` `:root`), shared classes (page header, stats, fields,
chips, callouts, empty states, skeletons, data tables), `components/ui/*` (Button gains
`secondary`/`danger` + sizes; Badge gains `brand`/`info`, no-wrap), `Brand` (original aperture logo kept),
`components/art/StitchArt` (SVG sculpture, variants hero/portrait/band), `PublicNav`, `PublicFooter`,
`AuthFrame`, `WorkspaceShell` (sidebar, breadcrumb header, Account requests now in admin nav),
Toaster, demo banner. Fonts are self-hosted and preloaded.

## Roadmap improvements (structure and logic unchanged)

New-token palette (rust only for errors); clearer node states (selected ring + halo, dashed unassessed,
"Knowledge NN%" vs "Lessons x/y" kept visibly separate, "Recommended" tag, check-pending with lock + text);
consistent connectors with direction dots; legend moved into a top strip (no longer covers cards; wraps
on mid widths); refined dock, sheet and CTAs; list view flattened; tokenised empty/loading states;
saved-roadmaps page tidied. Retained: radial layout, camera/fit/zoom/keyboard, expanded canvas, map/list
preference, Georgia node labels (validated legibility in `design-qa.md`), terrain image.

## Verification

- `tsc --noEmit`: clean. `next lint`: no warnings or errors.
- Unit tests (`npm test`): 323/323 pass.
- Playwright UX (`tests/ux`): 18/18 pass (learning, legal at 1440/355px, pricing, Sage).
- `next build`: succeeds; `/` is statically prerendered; no 3D runtime added, no new dependencies.
- Browser: every learner, public and staff route viewed at desktop width with the local demo
  (learner + staff); 14 public/learner routes checked at 360px with no horizontal overflow.

## Accessibility notes

Focus ring is a visible 2px forest outline; forced-colors rules kept; state never by colour alone
(answers, nodes, badges carry text/icons); muted text `#5F6863` meets AA on the paper background;
touch targets ≥40–44px in navigation, dock and forms; art is `aria-hidden`; all motion stops under
`prefers-reduced-motion` and the sculpture pauses off-screen.

## Limits and open items

- No Lighthouse/CWV field measurement was run; only build output and bundle sizes were checked.
- Onboarding was not viewed live (the demo learner is already onboarded); the Sage agent workspace
  is disabled for demo accounts, and saved roadmaps showed only the Free upgrade screen.
- No physical-device testing; responsive checks used browser emulation.
- Landing vignettes are clearly captioned as examples; no testimonials, counts or partners were added.
- `SubscriptionUpgrade` could accept a `className` so gated pages can control width (suggested by the
  roadmap work, not done).

## Follow-up changes

- Original aperture logo restored.
- Display type switched from Instrument Serif to bold Manrope everywhere, including roadmap node labels; Instrument Serif is no longer loaded.
- Dev server now uses Turbopack: first visit to a route went from 3–4.5s to about 1–1.3s locally; repeat visits about 0.5s.
- Added a top navigation progress bar so every internal link click gets immediate feedback.
