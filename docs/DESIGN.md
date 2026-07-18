# Design

## Current Direction

AI Converge Resource OS uses the final V15 Signal Ops design system.

The product is a private resource acquisition cockpit for one technical user. It helps search authorized or public learning resources, review candidates, pause for manual relay, archive and dedupe files, record provenance, and export `resource_manifest` to the separate 408 Obsidian + AI learning system.

The root route is a cinematic entry experience. The existing usable workbench remains intact at `/app`, and every operational page keeps its V15 task-first design.

## Route Surfaces

- `/`: independent product entry page with one primary `进入工作台` action.
- `/app`: existing V15 workbench home.
- `/candidates`, `/sources`, `/execution`, `/library`, `/handoff`, `/audit`, `/accounts`, `/settings`: existing operational pages.
- The entry page must never wait for the local API before it can render.
- Entering the workbench may use a normal document navigation so the entry experience and the operational bundle stay isolated.

## Entry Visual Language

The entry page uses Refero's Ameba style as the primary spatial structure, Dala as the high-density particle reference, and Specify as the 3D processing-pipeline reference. It copies the available design tokens and layout rules, not brand text, source assets, or unavailable application code.

- Use a full-bleed near-black canvas with no dashboard shell, sidebar, or card grid.
- Make the product name `AI Resource OS` the first-viewport headline.
- Use a full-bleed Three.js resource universe as the primary visual: a dimensional particle core, orbit rails, processing gates, and floating operational status panels.
- Use cyan/teal for trusted inflow, amber for authorization or manual relay, muted red for blocked work, and ink green for archived or Manifest-ready resources.
- Morph the constellation through four scroll chapters: discover, review, relay, archive/Manifest.
- Show selected fragments of the real workbench as perspective-staged product surfaces, not generic mock dashboards.
- Keep one primary CTA per viewport and use concise Chinese copy.
- Pointer response, parallax, trails, pulse, and scroll transitions are allowed on the entry page when they remain smooth.
- The 3D scene must be unframed and occupy the full page background; do not place it inside a decorative preview card.
- Pause off-screen animation, reduce particle density on mobile, and provide a static composition for `prefers-reduced-motion`.
- Avoid purple-blue AI gradients, neon server-room styling, decorative particle rain, glass-card grids, and large blur filters.

## Source Of Truth

Design package:

- `docs/design/README.md`
- `docs/design/final-v15-signal-ops-system.md`
- `docs/design/final-v15-visual-qa.md`

Final generated design references:

- `docs/design/picture/v15-signal-ops-system/`

Final implementation screenshots:

- `docs/design/picture/v15-frontend-implementation/`
- `docs/design/picture/v16-entry-3d-implementation/`

Use only the current sources listed above as implementation baselines.

## Visual Language

The UI should feel young, premium, dynamic, and operational. The drama comes from resource state, provenance, manual relay, validation, audit, and archive flow, not from decorative glow.

Use:

- Dark graphite and ink surfaces, never pure black.
- Crisp hairline borders and subtle inner highlights.
- Dense but readable ledgers.
- Strong right inspection drawers.
- Bottom execution, audit, validation, or telemetry bands.
- State-owned background particles and route traces.
- A consistent shell and panel rhythm across every page.

Avoid:

- Purple-blue AI gradients.
- Generic SaaS dashboards.
- Old enterprise admin tables.
- Cyberpunk neon.
- Decorative particle storms.
- Public download portal cues.
- Security-threat/CVE dashboards.
- Password vault UI.
- Any bypass implication.

## Shell

- Left rail: about `190px`.
- Top command/status header: about `68px`.
- Main workbench: the page's core task surface.
- Right inspection drawer: about `360-390px`.
- Bottom band: `180-220px` when needed.
- Grid rhythm: `8px`, `12px`, `16px`.
- Dense rows: `36-48px`.
- Log rows: `28-36px`.

All pages must keep stable dimensions and consistent component proportions. Do not allow mismatched frames, clipped actions, overlapping labels, or random card sizing.

## Background Modes

- `Signal Flow`: Home, Source Map, Risk & Audit, Command Palette.
- `Calm Graphite`: Candidate Review, Resource Library, Account Metadata, Settings.
- `Focus Grid`: Execution / Manual Relay, Handoff / Manifest Export.

Backgrounds must be switchable, restrained, and tied to business state. Motion must respect `prefers-reduced-motion`.

## State Colors

- Teal/cyan: trusted inflow and safe processing.
- Cool gray-blue: pending review.
- Amber: authorization, manual relay, warning, next action.
- Low-brightness red: failed or blocked.
- Ink green: archived, verified, Manifest-ready.

## Page Inventory

- Home: candidate queue, top status pulse strip, right resource inspector, bottom execution log.
- Candidate Review: dense review ledger, batch actions, risk/source/acquisition inspection.
- Resource Library: archive ledger, hash/provenance/dedupe/Manifest readiness.
- Execution / Manual Relay: step rail, authorized preview/download monitor, safe manual relay drawer.
- Handoff / Manifest Export: validation rail, export queue, Manifest preview, export history.
- Source Map / Adapter Library: controlled adapter topology, capability matrix, health, safety boundaries.
- Risk & Audit: append-only event ledger, selected event drawer, lineage, redaction.
- Account Metadata: safe account hints and external references only, never secrets.
- Settings / System Health: local paths, browser execution, privacy/logs, Manifest output, background modes, reset safety.
- Command Palette: keyboard-first overlay with grouped commands and selected-action preview.

## Safety

- No stored passwords, cookies, raw tokens, 2FA seeds, raw sessions, API keys, or long-term sessions.
- No paywall, captcha, private-group, platform-restriction, or credential bypass behavior.
- Login, 2FA, captcha, WeChat, cloud drive, and account access remain manual relay.
- Logs and audit records must be redacted.
- Manifest export is the only handoff to the separate 408 Obsidian + AI system.

## Verification Expectations

Before calling frontend work stable:

- Compare against the final V15 design references.
- Capture or review screenshots at `1440x900`.
- Check the workbench at `1024x768`, `1279x800`, `1280x790`, `1280x800`, `1366x768`, `1440x900`, `1536x730`, and `1920x1080`.
- Check the entry page at desktop, mobile, reduced-motion, WebGL context loss/recovery, and its `/app` handoff.
- Verify no console errors.
- Verify no body horizontal overflow.
- Verify no out-of-viewport controls.
- Run `npm run lint:web`, `npm run build:web`, `npm run test:web`, and the external-Chrome `scripts/audit-v15-ui.mjs` audit.
