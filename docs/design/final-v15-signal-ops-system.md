# Final V15 Signal Ops System

This is the final design source for the current product direction.

## Product

AI Converge Resource OS is a private personal resource acquisition cockpit. It helps one technical user find authorized or public learning resources, review candidates, pause for manual relay when credentials or platform verification are involved, archive and dedupe files, record provenance, and export `resource_manifest` for a separate 408 Obsidian + AI learning system.

It is not a public resource portal, download site, password vault, bypass tool, or security-threat dashboard.

## Visual Baseline

Source folder:

- `docs/design/picture/v15-signal-ops-system/`

Final generated references:

- `01-home-signal-ops-fusion-v15.png`
- `02-candidate-review-v15.png`
- `03-resource-library-v15.png`
- `04-execution-manual-relay-v15.png`
- `05-handoff-manifest-export-v15.png`
- `06-source-map-adapter-library-v15.png`
- `07-risk-audit-v15.png`
- `08-account-metadata-v15.png`
- `09-settings-system-health-v15.png`
- `10-command-palette-v15.png`

## Global Shell

- Left rail: about `190px`, icon-first and stable across pages.
- Top command/status header: about `68px`.
- Main workbench: dense ledger, topology, execution stage, export queue, settings matrix, or command overlay.
- Right inspection drawer: about `360-390px`, aligned with the central workbench.
- Bottom band: execution log, audit trail, lineage, validation history, or telemetry.
- Grid rhythm: `8px`, `12px`, and `16px`; no random panel sizes.
- Row rhythm: dense rows around `36-48px`, logs around `28-36px`.

## Background Modes

- `Signal Flow`: active state-bound resource flow, for Home, Source Map, Audit, and Command Palette.
- `Calm Graphite`: quiet dense work mode, for Candidate Review, Resource Library, Account Metadata, and Settings.
- `Focus Grid`: step-oriented background, for Execution and Handoff.

Background particles and traces are always business-state-owned. They must stay out of tables, body text, buttons, forms, and inspection content.

## State Colors

- Teal/cyan: trusted inflow and safe processing.
- Cool gray-blue: pending review.
- Amber: authorization, manual relay, warning, next action.
- Low-brightness red: failed or blocked.
- Ink green: archived, verified, Manifest-ready.

## Page Inventory

- Home: live resource candidate queue, status pulse strip, right resource inspector, bottom execution log.
- Candidate Review: candidate ledger, batch actions, selected candidate risk/source/acquisition inspection.
- Resource Library: archive ledger, dedupe, metadata, provenance, Manifest readiness.
- Execution / Manual Relay: safe acquisition step rail, authorized preview/download monitor, manual relay drawer.
- Handoff / Manifest Export: validation rail, export queue, Manifest preview, export history.
- Source Map / Adapter Library: adapter topology, capability matrix, health, safety boundaries, run log.
- Risk & Audit: append-only audit ledger, selected event detail, lineage, redaction.
- Account Metadata: safe account hints only, forbidden secret fields, manual relay notes.
- Settings / System Health: local paths, browser execution, privacy/logs, Manifest output, background modes, reset safety.
- Command Palette: keyboard-first command overlay with grouped commands and selected-action preview.

## Safety Boundaries

- No stored passwords, cookies, raw tokens, 2FA seeds, raw sessions, or long-term sessions.
- No paywall, captcha, private-group, platform-restriction, or credential bypass behavior.
- Login, 2FA, captcha, WeChat, cloud drive, and account access remain manual relay.
- Audit/event logs must be redacted.
- The 408 Obsidian + AI system remains separate and only receives manifest output.

## Implementation Guardrails

- First screen is the workbench, never a marketing landing page.
- Do not copy generated text blindly. Use product-owned Chinese labels and readable microcopy.
- Use one icon system in implementation.
- Use real semantic controls for buttons, tabs, toggles, selects, dialogs, and command palette interactions.
- Respect `prefers-reduced-motion`; looping background motion must degrade to static state signals.
- Keep the layout stable at `1440x900`, `1280x800`, and short desktop sizes.
