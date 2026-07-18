# AI Converge Resource OS Web

V16 entry experience and V15 Signal Ops workbench for the private AI resource acquisition cockpit.

## Run

From the project root:

```bash
npm run dev:web
```

The Vite app runs on `http://127.0.0.1:5173`; the workbench is available at `/app`. Start the local API from the repository root with `npm run dev:api`.

## Verify

```bash
npm run lint:web
npm run build:web
npm run test:web
```

For visual stability across the final V15 desktop viewports:

```bash
node scripts/audit-v15-ui.mjs
```

## Design Baseline

Use the final V15 workbench pack and V16 entry implementation:

- `docs/design/final-v15-signal-ops-system.md`
- `docs/design/final-v15-visual-qa.md`
- `docs/design/picture/v15-signal-ops-system/`
- `docs/design/picture/v16-entry-3d-implementation/`

Use only the current design sources listed above.
