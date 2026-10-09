# Checkpoint 2 — IPC Boundary

**Status:** Main-process IPC layer implemented and tested. The trust boundary is
defined and enforced. The app is not yet *launched* here (no display; Electron
bundling is the next step) — but all boundary logic is unit-tested without it.

## What was built

The renderer is treated as hostile-by-default. The boundary is split so the
security-critical logic is testable in isolation from Electron:

| Module | Electron? | Responsibility |
|--------|-----------|----------------|
| `ipc/contract.ts` | no | The closed set of channels + request/response types (the entire surface) |
| `ipc/validate.ts` | no | Runtime validation of every payload (types, length caps, unknown-field rejection) |
| `ipc/sender.ts` | no | Pure sender-trust predicate (`assertTrustedSender`) |
| `ipc/service.ts` | no | `VaultService`: validated façade over `VaultCore`; locked-state + create/unlock preconditions; metadata-only exposure |
| `ipc/register.ts` | yes | Adapts `IpcMainInvokeEvent` → `SenderInfo`, enforces trust, dispatches, sanitizes errors |
| `main.ts` | yes | Hardened `BrowserWindow`, navigation/window lockdown, permission denial, single instance |
| `preload.ts` | yes | Frozen `window.vault` bridge over `ipcRenderer.invoke` on fixed channels |
| `renderer/` | — | Placeholder page (reads status) + strict CSP; real UI is next |

## Security properties (and where enforced)

- **Narrow operations:** 11 explicit channels, membership-checked; nothing else is reachable.
- **Sender/frame validation:** every invocation must come from our window's webContents, be the top-level main frame (no iframe), and be loaded from the exact bundled app URL. Re-checked per call against the live window.
- **Runtime argument validation:** all payloads validated in the main process before reaching `VaultCore`; unknown update fields and oversized inputs rejected.
- **Locked-state checks:** entry operations throw while locked; create refuses if a vault exists; unlock refuses if none exists or already unlocked.
- **Least exposure:** a password crosses *inbound* when the renderer creates/edits an entry, but a *stored* password is **returned** to the renderer only via an explicit `entry:reveal` — `entry:list` and the `entry:add`/`update` responses are metadata only. (Future: copy-to-clipboard should be done in the main process rather than returning the secret.)
- **Error sanitization:** only `ValidationError`/`AuthError` messages cross back; everything else collapses to `"operation failed"`.
- **Renderer hardening:** contextIsolation on, nodeIntegration off, sandbox on, strict CSP (`default-src 'none'`), navigation + `window.open` blocked, all permissions denied.

## Tests — 38/38 passing

New since checkpoint 1: `sender.test.ts` (5), `validate.test.ts` (6), `service.test.ts` (6) — covering trusted/untrusted senders, malformed payloads, locked-state refusals, metadata-only listing vs. explicit reveal, and a full change-password cycle through the service. See `TEST-RESULTS.md` (regenerated).

## Status update

All three follow-ups below were **completed** in the MVP phase (see
[PROJECT-REPORT.md](PROJECT-REPORT.md) and [BUILD-PLAN.md](BUILD-PLAN.md)):

1. ✅ **Build pipeline** — `scripts/build.mjs` (esbuild): `main.js` (ESM),
   `preload.cjs` (CJS), `renderer.js` (ESM) + HTML. `npm start` launches it.
2. ✅ **Real renderer UI** — create/unlock, list/search, add/edit/delete, reveal,
   generator, clipboard copy, manual + auto lock, change master password.
3. ✅ **E2E smoke test** — `scripts/smoke.mjs` (playwright-core) launches the real
   app and verifies the IPC path + persistence (12/12 checks).

Then: project #2, the packet sniffer.
