# Build Plan

## Architecture

```
┌──────────────── Electron main process (trusted) ────────────────┐
│                                                                  │
│  main.ts ── hardened BrowserWindow, nav/permission lockdown,     │
│             wires clipboard + auto-lock + lock-notify            │
│    │                                                             │
│  register.ts ── ipcMain.handle per channel; sender/frame check;  │
│    │            error sanitization                               │
│  service.ts (VaultService) ── arg validation, locked-state,      │
│    │           metadata-only exposure, clipboard, auto-lock      │
│  autolock.ts · validate.ts · sender.ts · contract.ts  (pure)     │
│    │                                                             │
│  core/ (VaultCore) ── Argon2id KDF, AES-256-GCM, envelope wrap,  │
│          strict file format, atomic saves, generator            │
└──────────────────────────────┬───────────────────────────────────┘
                               │  narrow IPC (frozen window.vault bridge)
┌──────────────────────────────┴──────────── renderer (untrusted) ─┐
│  preload.ts (CJS, sandbox) → window.vault                         │
│  renderer/ (TS SPA) ── views, generation-guard, CSP               │
└───────────────────────────────────────────────────────────────────┘
```

Design principle: **all security-critical logic is Electron-free and unit-tested**
(`core/*`, `ipc/{contract,validate,sender,service,autolock}`); the Electron layer
(`main`, `register`, `preload`) is thin glue, verified by the E2E smoke test.

## Phases

| Phase | Scope | Status |
|-------|-------|--------|
| 0 | Design spec (crypto, AAD byte layout, threat model) | ✅ Done |
| 1 | Headless vault core + unit tests (KDF, AEAD, format, atomic save, generator) | ✅ Done |
| 1R | Core review fixes (in-memory rollback, honest memory/durability docs) | ✅ Done |
| 2 | IPC boundary: contract, validation, sender trust, service, Electron glue | ✅ Done |
| 2R | IPC review fixes (lock-race rollback guard, register-once) | ✅ Done |
| 3 | Features: clipboard copy, auto-lock, lock-clears-UI | ✅ Done |
| 4 | Build pipeline (esbuild) + full renderer UI | ✅ Done |
| 5 | Launch the real app; E2E smoke + persistence; screenshots | ✅ Done |
| 6 | Docs + GitHub | ✅ Done |
| 7 | Cross-platform packaging/signing; CI E2E | ⬜ Remaining |

## Completed work

- Envelope encryption (Argon2id KEK → random AES-256-GCM DEK), domain-separated
  AAD with byte-exact test fixtures, strict file parsing, atomic crash-safe saves.
- Closed IPC channel set with per-call sender/frame validation, runtime argument
  validation, locked-state enforcement, error sanitization.
- Main-process clipboard copy with auto-clear; inactivity + manual lock with
  renderer secret-wipe; master-password change (wrap-only).
- Dependency-free renderer SPA with a generation guard against post-lock results.
- esbuild build pipeline; `npm start` launches the bundled app.
- 47 unit tests, E2E smoke test (12 checks) against the real app, screenshots.

## Remaining work

- Packaging/signing per OS (`electron-builder` or `electron-forge`).
- Run the smoke test in CI (headless runners).
- Optional: configurable auto-lock timeout and generator options in the UI;
  import/export; key-stretching parameter tuning per machine.

## Verification steps (how each phase was checked)

- **Unit:** `npm run typecheck` and `npm test` — crypto, format, boundary, autolock.
- **E2E:** `npm run build && npm run test:smoke` — launches `dist/main.js` twice
  with a throwaway data dir, drives the real preload/IPC path, checks persistence.
- **Visual:** `node scripts/screenshots.mjs` — captures the running UI.
- Results captured in [TEST-RESULTS.md](TEST-RESULTS.md).
