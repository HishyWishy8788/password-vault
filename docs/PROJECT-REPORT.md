# Project Report

## Summary

A local desktop password manager (TypeScript + Electron) was designed, built, and
verified to a working MVP on macOS. It uses envelope encryption (Argon2id +
AES-256-GCM), a hardened renderer↔main trust boundary, and a full UI. The real app
was launched and exercised end-to-end, including persistence across restarts.

## Implementation results

- **Crypto core:** Argon2id (hash-wasm) derives a KEK that wraps a random 32-byte
  AES-256-GCM DEK. Independent nonces and domain-separated, length-prefixed AAD for
  the DEK-wrap vs. the vault payload; KDF parameters authenticated in the wrapper
  only, so a password change is wrap-only. Strict file parsing and KDF bounds
  before any derivation; atomic crash-safe saves.
- **Trust boundary:** 12 explicit IPC channels; per-call sender/frame validation;
  runtime argument validation; locked-state enforcement; error sanitization.
  Window hardened (isolation, sandbox, CSP, nav/permission lockdown); renderer sees
  only a frozen `window.vault` bridge.
- **Features:** create/unlock, list/search/add/edit/delete, reveal/hide,
  generator, main-process clipboard copy with auto-clear, manual + inactivity
  auto-lock with UI secret-wipe, master-password change.
- **Delivery:** esbuild build pipeline (ESM main / CJS preload / ESM renderer),
  `npm start`, E2E smoke test, screenshots.

## Bugs found and fixed (during self-review and build)

1. **In-memory/disk divergence on failed save.** `addEntry`/`updateEntry`/
   `deleteEntry` mutated memory before persisting; a failed save left memory ahead
   of disk. Fixed with apply-to-new-array-then-commit and rollback. *(Phase 1R)*
2. **Master password required on every save.** The original `#persist` re-derived
   the KEK and re-wrapped the DEK on each write, which would have forced the
   renderer to cache the master password. Refactored so normal saves use only the
   in-memory DEK; the password is needed only at create/unlock/changePassword.
3. **Password change re-encrypted the whole vault.** The first `changePassword`
   generated a new vault nonce; the "wrap-only" test caught it. Fixed to reuse the
   vault ciphertext verbatim. *(Phase 2)*
4. **Lock/in-flight race in rollback.** If `lock()` ran during an entry write, the
   rollback dereferenced a now-null `#plaintext` and threw a `TypeError` masking the
   real error. Guarded by checking the session is unchanged before rolling back.
5. **Duplicate IPC handler registration.** `registerIpc` ran inside `createWindow`,
   so re-creating the window (macOS `activate`) would call `ipcMain.handle` twice
   per channel and throw. Moved to a single registration; expected sender resolved
   against the live window per call.

Each fix landed with a regression test (where unit-testable).

## Testing evidence

- **Typecheck:** `tsc --noEmit` clean.
- **Unit:** 47/47 pass (vitest) — AAD byte fixtures, validation-vs-authentication,
  wrap-only password change, atomic-save durability, rollback, sender trust,
  argument validation, service boundary, auto-lock, clipboard copy/clear.
- **End-to-end:** 12/12 checks pass (`scripts/smoke.mjs`) against the *built* app:
  fresh-launch status, create+unlock, add, metadata-only listing, reveal, clipboard
  copy, wrong-password rejection, lock, listing-while-locked rejection, reopen finds
  the vault, entry persisted across restart, persisted password decrypts.
- **Launch:** Electron v44.7.0 downloaded and the app verified to launch on macOS;
  screenshots in `docs/screenshots/` are of the running app.
- Captured output: [TEST-RESULTS.md](TEST-RESULTS.md).

**Not verified:** Windows/Linux behavior; packaged/signed installers; long-running
or large-vault performance; any formal security audit.

## Limitations

See [README](../README.md#limitations). Key points: no rollback/anti-replay
protection, old backups survive a password change, approximate size leakage, no
guaranteed memory erasure in JS, no defense against a compromised OS, local-only.

## Lessons learned

- **Tests encode the spec.** The "wrap-only" and validation-vs-authentication
  tests caught real design mistakes immediately; writing them first paid off.
- **Verify facts against primary sources.** An early "Node added Argon2 in 24.7.0"
  claim was dismissed from search snippets, then confirmed true from the release
  notes — a reminder to check the source, not the summary.
- **Separate security logic from the framework.** Keeping the crypto and IPC logic
  Electron-free made ~90% of the system unit-testable without a display and kept
  the Electron glue small enough to cover with one E2E test.
- **"Tests pass" ≠ "it runs."** Launching the real app surfaced integration
  concerns (ESM-main/CJS-preload split, clipboard type collision with DOM libs) that
  unit tests could never show.
