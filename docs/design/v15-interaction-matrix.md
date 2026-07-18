# V15 Interaction Matrix

Status: active closure checklist for the final V15 reference pack.

## Home

| Control | Required behavior | Current closure target |
| --- | --- | --- |
| Command launcher | Opens keyboard command palette | API/local navigation |
| Background switcher | Cycles the three approved modes | Local persisted override |
| Candidate row | Selects the matching right-side inspector | Local selection |
| Batch authorization/get/archive/dedupe/manifest | Must not imply automation without a scoped API | Explicit unavailable reason until a typed batch workflow exists |
| Right-drawer next actions | Navigate to Manual Relay, Handoff, or Audit with selected context | Local navigation/context |
| Log filters | Change the rendered audit/log view | Local filter state |
| Empty-flow canvas controls | Change density and bounded zoom when the flow canvas is mounted | Local view state |

## Candidate Review

| Control | Required behavior | Current closure target |
| --- | --- | --- |
| Confirm/later/reject | Persist candidate decision | API |
| Manual review | Routes to the user-owned manual relay workflow, never claims a completed review | Explicit manual-relay handoff |
| Add to Manifest | Must only queue after archive/readiness conditions are satisfied | Explicit unavailable reason until typed queue API exists |
| Filter/search | Changes visible candidates and selected candidate | Local state |
| Inspector close | Collapses the inspector without losing selection | Local state |
| Activity tabs/filter/pause | Filter the displayed activity set or show a specific unavailable state | Local state / explicit unavailable reason |

## Resource Library

| Control | Required behavior | Current closure target |
| --- | --- | --- |
| Metadata save/restore | Guarded, append-only metadata history | API |
| Keeper selection | Persist non-destructive keeper decision | API |
| Manifest preview | Shows selected resource's manifest fragment | Local typed preview |
| Copy fragment | Copies the rendered fragment with adjacent feedback | Local clipboard action/fallback |
| Batch export/metadata/more | Must not claim a batch mutation without an API | Explicit unavailable reason |
| Inspector close | Collapses inspector without losing selection | Local state |

## Settings

| Control | Required behavior | Current closure target |
| --- | --- | --- |
| Retention windows | Persist log windows | API |
| Retention cleanup | Preview first, then exact confirmation | API |
| Reset local baseline | Explicit two-step reset | API |
| Background modes | Persist local display preference | Local persisted override |
| Local-only draft rows | Must describe their local scope and never impersonate backend persistence | Local draft state / explicit unavailable reason |

Final interaction semantics:

- Candidate activity is loaded on demand with the dashboard. No polling loop is active, so `暂停自动刷新` is disabled and identifies that exact reason.
- Settings log tabs and the component selector filter only the already loaded, redacted audit rows. Tabs expose pressed state, the selector is controlled, component options are derived from loaded rows, and `清空视图` clears only the local view without deleting append-only audit data.

## Remaining Pages

Execution, Handoff, Source Map, Risk & Audit, Account Metadata, and Command Palette follow the same classification: controls are API-backed, local navigation or preference actions, typed previews, or explicitly unavailable with a reason. `scripts/audit-v15-ui.mjs` covers all nine routes plus the command palette. The safety rule remains fixed: no visible control may claim it performed a resource mutation unless the relevant local API has returned success.

## V15 Closure Update (2026-07-11)

- Home log filters now filter rendered rows by actual log tone and expose pressed state.
- The empty-flow canvas density and zoom controls now change bounded local view state.
- Account Metadata refreshes through the live dashboard API. Filtering, history, export, and single-page pagination are either disabled or report the missing read/export contract next to the surface.
- Execution loads runs from `GET /api/runs`; only `queued` and `waiting_human` runs expose local cancellation through `POST /api/runs/{run_id}/cancel`. Running or terminal runs never present a cancel control, and success copy explicitly says external downloads were not interrupted.
- Command Palette focus enters the combobox, remains trapped on Tab, closes on Escape, and returns to the launcher.
- Runtime audit covers 60 route/viewport combinations across `1440x900`, `1280x800`, `1279x800`, `1100x768`, `1024x768`, and `1536x730`.

Current closure: single-source retry, run cancellation guards, Manifest preview/export receipts, archive verification, metadata history and protected retention cleanup are API-backed. Any future account export, destructive catalog mutation, automatic login, or browser-session action must remain absent or explicitly unavailable until a safe backend contract exists.
