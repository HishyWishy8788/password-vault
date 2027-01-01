# Password Vault

A local, offline desktop password manager built with **TypeScript + Electron**.
It demonstrates applied cryptography done correctly and careful reasoning about
Electron's renderer↔main trust boundary — the kind of design decisions a security
engineer is expected to defend.

> Portfolio project. **Not audited and not production-ready** — see
> [Limitations](#limitations). Use dummy credentials.

![Entry list](docs/screenshots/03-list.png)

<p>
  <img src="docs/screenshots/01-create.png" width="32%" alt="Create vault" />
  <img src="docs/screenshots/02-add.png" width="32%" alt="Add entry" />
  <img src="docs/screenshots/04-detail.png" width="32%" alt="Entry detail with reveal" />
</p>

## Features

- **Create / unlock** a single local vault with a master password.
- **Entries:** list, search, add, edit, delete.
- **Explicit show / hide** of a stored password (masked by default, hidden again
  after 30 seconds).
- **Password generator** with length and character choices (CSPRNG, rejection
  sampling — no modulo bias).
- **Copy to clipboard in the main process** with 20-second auto-clear; the stored
  password is never returned to the renderer just to copy it.
- **Manual lock**, **inactivity auto-lock** (5 min), and locking when the computer
  sleeps or its screen locks; locking wipes displayed
  secrets, and any in-flight request that resolves after a lock is discarded.
- **Master password rule** (12+ varied characters, typed twice), enforced in the
  main process for new and changed passwords.
- **Change master password** without re-encrypting the whole vault (wrap-only).

## Security model

- **Envelope encryption.** The master password is run through **Argon2id**
  (via `hash-wasm`) to derive a key-encryption key (KEK). A random 32-byte
  data-encryption key (DEK) actually encrypts the vault with **AES-256-GCM**; the
  DEK is stored wrapped by the KEK. Changing the master password only re-wraps the
  DEK.
- **Authenticated encryption with domain-separated AAD.** The DEK-wrap and the
  vault payload use independent nonces and distinct, length-prefixed additional
  authenticated data, bound to a random `vaultId`, so ciphertexts can't be spliced
  and the KDF parameters are authenticated.
- **Strict parsing before crypto.** Unknown version, malformed base64, wrong field
  lengths, oversized files, and out-of-bounds KDF parameters are rejected *before*
  any key derivation. Decrypted output is never used unless the GCM tag verifies.
- **Atomic, crash-safe saves.** Write to an `O_EXCL` temp file → `fsync` → atomic
  `rename` → directory `fsync`. A failed save leaves the previous vault intact.
- **Hardened Electron boundary.** `contextIsolation` on, `nodeIntegration` off,
  `sandbox` on, strict CSP (`default-src 'none'`, no inline scripts or styles), navigation and `window.open`
  blocked, all permission requests denied. The renderer reaches main only through
  a frozen `window.vault` bridge over a closed set of IPC channels; every call is
  validated and its sender/frame is checked in the main process.

Full technical spec: [docs/DESIGN.md](docs/DESIGN.md).

## Stack

TypeScript · Electron 44 (Node 24) · `hash-wasm` (Argon2id) · Node `crypto`
(AES-256-GCM) · esbuild (bundling) · Vitest (unit) · playwright-core (E2E).

## Setup & commands

```bash
npm install          # install dependencies (downloads the Electron binary)
npm run typecheck    # tsc --noEmit
npm test             # unit tests (vitest)
npm run build        # bundle to dist/ (ESM main, CJS preload, ESM renderer)
npm start            # launch the built app (electron dist/main.js)
npm run test:smoke   # end-to-end: launch the real app, drive the IPC path
npm run test:ui      # end-to-end: click through the real app like a user
```

All of the above were run on macOS during development; see
[docs/TEST-RESULTS.md](docs/TEST-RESULTS.md) for captured output.

## Tested / verified

CI runs all of these on every pull request, along with `npm audit`.

- **Unit tests** cover the crypto, file format, IPC validation and locking, and
  `tsc --noEmit` is clean.
- **UI test:** creates a vault, adds, edits, searches, locks and deletes through the
  real interface.
- **Smoke test** against the *real* built app —
  create, add, list (metadata only), reveal, clipboard copy, wrong-password
  rejection, lock, and **persistence across close/reopen** with correct
  decryption. The Electron app was verified to **launch** (v44.7.0) on macOS; the
  screenshots above are of the running app.
- Unit tests are *not* treated as proof the app launches — that is what the smoke
  test and screenshots establish.

## Limitations

- **Not audited; not production-ready.** A learning/portfolio project.
- **No rollback / anti-replay protection** — an old vault backup plus the old
  master password still decrypts; reverting to a prior vault state is undetectable.
- **Old backups survive a password change** (the DEK is unchanged).
- Whole-vault encryption leaks the **approximate total size**.
- JavaScript cannot guarantee secure memory erasure; `lock()` zeroes the DEK buffer
  and drops references but immutable strings and GC timing remain.
- Does **not** defend against a compromised OS (keylogger, memory scraper).
- Local-only: **no cloud sync, no sharing, no browser extension**.

## Implementation status

MVP complete and verified on macOS: core crypto, IPC boundary, full renderer UI,
build pipeline, and an end-to-end smoke test. Not yet done: cross-platform
packaging/signing (`electron-builder`).
See [docs/PROJECT-REPORT.md](docs/PROJECT-REPORT.md) and
[docs/BUILD-PLAN.md](docs/BUILD-PLAN.md).

## License

Not yet licensed. All rights reserved by the author pending a license decision.
