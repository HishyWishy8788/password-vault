# Build & Run

> Status: **wired and working.** Implemented in `scripts/build.mjs` (esbuild). The
> app has been built and launched on macOS; see
> [TEST-RESULTS.md](TEST-RESULTS.md) and [PROJECT-REPORT.md](PROJECT-REPORT.md).
> Quick commands: `npm run build` then `npm start` (or `npm run test:smoke`).

## Outputs needed

| File | Module format | Why |
|------|---------------|-----|
| `dist/main.js` | ESM | Electron 44 supports ESM main; `"type": "module"` is set |
| `dist/preload.cjs` | **CommonJS** | Sandboxed preloads must be CJS and self-contained (bundle `CHANNELS` in) |
| `dist/renderer/renderer.js` | ESM | Loaded by `index.html` as `<script type="module">`, allowed by CSP `script-src 'self'` |
| `dist/renderer/index.html` | — | Copied from `src/renderer/index.html` |

## Suggested tooling

- `tsc` for typechecking (already: `npm run typecheck`).
- `esbuild` (or electron-vite) for bundling, because it handles the ESM-main /
  CJS-preload split cleanly:
  - `esbuild src/main.ts --bundle --platform=node --format=esm --external:electron --outfile=dist/main.js`
  - `esbuild src/preload.ts --bundle --platform=node --format=cjs --external:electron --outfile=dist/preload.cjs`
  - `esbuild src/renderer/renderer.ts --bundle --format=esm --outfile=dist/renderer/renderer.js`
- Copy `src/renderer/index.html` → `dist/renderer/`.
- `main.ts` already expects `preload.cjs` and `renderer/index.html` beside it.

## Run (once bundled)

```
npx electron dist/main.js
```

## Packaging (later)

`electron-builder` or `electron-forge` for signed, per-OS installers. hash-wasm
is pure WASM, so there is no native module to rebuild for Electron's ABI.
