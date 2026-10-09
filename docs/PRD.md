# Product Requirements — Password Vault

## Intended users

- **Primary:** the author (Hisham Ahmad), as a learning and portfolio project to
  demonstrate applied cryptography and Electron security engineering.
- **Secondary (hypothetical):** a single individual who wants a simple, local,
  offline place to store credentials on one machine.

## Problem

General-purpose notes and spreadsheets store passwords in plaintext. A credible
password manager must encrypt credentials under a master password using vetted
primitives, and — because it is a desktop app built on web technology — must
correctly isolate the untrusted UI layer from the code that holds keys.

## Goals

1. Encrypt a local vault under a master password using modern, vetted primitives
   (Argon2id + AES-256-GCM), with the key hierarchy and authentication done
   correctly.
2. Enforce a real trust boundary between the Electron renderer and main process.
3. Provide a usable desktop UI for everyday credential management.
4. Be demonstrably correct: automated tests for the crypto/boundary logic and an
   end-to-end test that launches the real app.

## Non-goals (scope exclusions)

- No cloud sync, account system, or multi-device support.
- No credential sharing or team features.
- No browser extension or autofill.
- No mobile app.
- No rollback/anti-replay protection.
- No per-entry encryption.
- Not a security-audited or production-grade product.

## MVP requirements

| # | Requirement |
|---|-------------|
| R1 | Create a new encrypted vault protected by a master password |
| R2 | Unlock an existing vault; reject a wrong master password |
| R3 | List, search, add, edit, and delete entries |
| R4 | Mask passwords by default; reveal/hide a stored password on explicit action |
| R5 | Generate strong random passwords (CSPRNG, selectable classes) |
| R6 | Copy a password to the clipboard from the main process, auto-clearing it |
| R7 | Manual lock and inactivity auto-lock; locking clears displayed secrets |
| R8 | Change the master password without re-encrypting all entries |
| R9 | Persist the vault to disk and reload it after the app is reopened |
| R10 | Harden the renderer↔main boundary (isolation, sandbox, sender validation, CSP) |

## Acceptance criteria

- **AC1 (R1–R2):** Creating then reopening the app finds the vault; the correct
  password unlocks it and a wrong password is rejected. *Verified by the smoke test.*
- **AC2 (R3):** An added entry appears in the list and survives a restart.
  *Verified by the smoke test and unit tests.*
- **AC3 (R4):** Listings and add/edit responses contain no password field; the
  password is returned only via an explicit reveal. *Verified by unit + smoke tests.*
- **AC4 (R6):** Copy places the password on the clipboard and clears it after the
  timeout; it is cleared on lock. *Verified by unit tests (injected clipboard/timers).*
- **AC5 (R7):** Auto-lock and manual lock lock the core and notify the renderer,
  which clears secrets; results arriving after a lock are discarded.
  *Verified by unit tests; UI guard implemented.*
- **AC6 (R8):** After a password change, the new password unlocks and the old one
  fails, with entries preserved and the vault ciphertext unchanged.
  *Verified by unit tests.*
- **AC7 (R9):** Vault persists across close/reopen and decrypts correctly.
  *Verified by the smoke test.*
- **AC8 (R10):** IPC is a closed channel set with per-call sender/frame validation
  and argument validation; the window is hardened. *Verified by unit tests;
  configuration in `src/main.ts`.*

## Status

All MVP requirements implemented and verified on macOS. See
[PROJECT-REPORT.md](PROJECT-REPORT.md).
