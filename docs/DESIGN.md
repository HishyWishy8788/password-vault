# Password Vault — Design Specification

**Project:** Local password manager (portfolio project for Hisham Ahmad)
**Status:** Design locked — ready for implementation
**Date:** 2026-10-07
**Stack:** TypeScript + Electron 44 (Node 24.x) · Argon2id via `hash-wasm` · AES-256-GCM via `node:crypto`

---

## 1. Understanding Summary

- **What:** A local, offline desktop password manager. A single encrypted vault file on disk, unlocked by a master password, holding credential entries (title/username/password/url/notes).
- **Why:** A portfolio project that demonstrates practical applied cryptography and, specifically, correct reasoning about a multi-process trust boundary — a security skill in its own right.
- **Who:** The author, for learning and résumé signal. Single local user; dummy credentials during development.
- **Key constraints:** Local-only (no cloud sync, no network). Use vetted crypto libraries — never hand-rolled primitives. Keys and the full decrypted vault never leave Electron's main process.
- **Explicit non-goals (MVP):** No cloud sync, no sharing, no browser extension, no multi-user, no rollback/anti-replay protection, no per-entry encryption, no mobile.

## 2. Assumptions

- Single filesystem for the vault file (so `rename()` is atomic).
- One user unlocking one vault per app instance.
- The host OS is trusted while the app runs; this design does **not** defend against a compromised OS, a keylogger, or memory-scraping malware on the live machine.
- Resource limits below are **application choices tuned for this MVP**, not universal security recommendations.

## 3. Decision Log

| # | Decision | Alternatives considered | Why |
|---|----------|------------------------|-----|
| 1 | Build all three projects; password manager first | Single project; sketch-all-first | Finish one deeply; sets up systems work later |
| 2 | TypeScript + Electron | Python CLI; Rust | Broader engineering signal; multi-process trust boundary is itself a security story |
| 3 | Argon2id (KDF) + AES-256-GCM (AEAD) | Fernet / AES-CBC+HMAC | Modern best practice; every moving part is explicit and defensible |
| 4 | `hash-wasm` for Argon2id | `argon2` native; `node:crypto.argon2` (exists as of Node 24.7.0) | Pure-WASM → identical cross-OS packaging, no native rebuild, no dependence on bundled-Node version. Now a *choice*, not a necessity. |
| 5 | Envelope encryption (KEK wraps a random DEK) | Direct key from master password | Password change = re-wrap only, no full re-encrypt |
| 6 | Single whole-vault encrypted blob | Per-entry encryption | Per-entry buys nothing with one DEK for MVP; only cost is leaking approximate total size |
| 7 | Core vault module built & unit-tested headless first, then IPC + renderer UI | UI-first | Security core is testable in isolation; "CLI-first then GUI" intent preserved inside Electron |
| 8 | Master password required only at create / unlock / changePassword; normal saves use the in-memory DEK and rewrite the existing wrapped DEK unchanged | Re-derive KEK + re-wrap on every save | Envelope encryption means a save only needs the DEK; avoids the renderer caching the master password for every write |
| 9 | IPC split into a pure, testable `VaultService` + validators + sender predicate, with thin Electron glue (`main`/`preload`/`register`) | Logic inline in ipcMain handlers | Security-critical boundary logic is unit-tested without launching Electron |

## 4. Architecture & Trust Boundary

```
┌─────────────────────────────┐        narrow IPC         ┌──────────────────────────────┐
│ Renderer (UI)               │  ───────────────────────▶ │ Main process                   │
│ - renders entry lists       │   request/response        │ - holds KEK, DEK, decrypted    │
│ - types master pw (transient)│  ◀─────────────────────── │   vault (in memory only)       │
│ - shows a revealed pw (explicit)│                        │ - all crypto + file I/O here   │
│ contextIsolation: true      │                            │ - validates sender of every    │
│ nodeIntegration: false      │                            │   IPC event                     │
│ sandbox: true               │                            └──────────────────────────────┘
└─────────────────────────────┘
          via a minimal preload bridge (contextBridge) exposing only named operations
```

**Rule:** encryption keys and the full decrypted vault **never leave main**. The renderer unavoidably handles *some* plaintext transiently (typing the master password; rendering one explicitly-revealed entry). So the operative constraints are:

1. Renderer receives **only the fields needed for the current action** (entry *list* = titles/usernames/metadata; a password is sent only on an explicit per-entry reveal).
2. Passwords stay **masked until explicit reveal**.
3. Every IPC channel is a **narrowly-defined operation with sender validation** (verify `event.senderFrame` is our own main window, reject anything else).

**IPC surface (the only channels):**
`vault:create`, `vault:unlock`, `vault:lock`, `entry:list` (metadata only), `entry:reveal` (one entry's secret), `entry:add`, `entry:update`, `entry:delete`, `vault:changePassword`, `password:generate`.

## 5. Cryptographic Design

**Fixed lengths (locked):**

| Item | Length |
|------|--------|
| DEK (data-encryption key) | **32 bytes** (random, AES-256) |
| vaultId | **16 bytes** (random) |
| KDF salt | **16 bytes** (random) |
| GCM nonce (each, independent) | **12 bytes** |
| GCM auth tag (each) | **16 bytes** |

**Key hierarchy (envelope encryption):**

```
master password ──Argon2id(salt, m, t, p)──▶ KEK (32 bytes)
random DEK (32 bytes) ──AES-256-GCM(KEK, nonce_w, AAD_dekwrap)──▶ wrappedDek
vault JSON ──────────AES-256-GCM(DEK, nonce_v, AAD_vault)──────▶ vault ciphertext
```

- **Separate, independent nonces** for the DEK-wrap and the vault payload.
- **Password change = re-wrap only:** fresh salt → new KEK → re-encrypt (re-wrap) the *same* DEK with a new `nonce_w`. The vault ciphertext is untouched. This is why KDF params are authenticated by the wrapper but **excluded from the vault payload's AAD**.

**Resource limits (MVP application choices, to be benchmarked on target hardware):**
- Argon2id memory ceiling: **256 MiB**. Default params to benchmark around: `m = 65536 KiB (64 MiB), t = 3, p = 1`.
- Accepted bounds on load: `m ∈ [19456, 262144] KiB`, `t ∈ [1, 10]`, `p ∈ [1, 4]`.
- **Only one key derivation at a time** (serialized; no concurrent Argon2id).
- Vault file size cap: **10 MiB**.

## 6. On-Disk File Format

`MAGIC` is a **constant used only when constructing AAD** — it is *not* a field stored in or read from the JSON. The JSON carries a numeric `version`, which is validated on parse.

```jsonc
{
  "version": 1,
  "vaultId": "<b64, 16 bytes>",
  "kdf": { "algo": "argon2id", "salt": "<b64, 16 bytes>", "m": 65536, "t": 3, "p": 1 },
  "wrappedDek": { "nonce": "<b64, 12 bytes>", "ct": "<b64, 32B DEK + 16B tag>" },
  "vault":      { "nonce": "<b64, 12 bytes>", "ct": "<b64, entries JSON + 16B tag>" }
}
```

**Decrypted vault plaintext (never written to disk in the clear):**
```jsonc
{
  "entries": [
    { "id": "<uuid>", "title": "", "username": "", "password": "",
      "url": "", "notes": "", "createdAt": "<iso>", "updatedAt": "<iso>" }
  ]
}
```

## 7. AAD Byte Encoding (canonical, unambiguous)

Primitive — every variable-length field is length-prefixed:
```
field(b)             = u32be(b.length) || b          // b = raw bytes
u16be(n), u32be(n)   = fixed-width big-endian unsigned integers
MAGIC                = ascii("PMV1")                 // 50 4D 56 31
```

**Strict integer rules before encoding:** `version`, `m`, `t`, `p` must be validated as non-negative integers within their declared ranges — reject fractions, negatives, non-integers, or any value that would silently truncate when packed into its fixed width.

```
AAD_dekwrap =
    MAGIC
 || field(ascii "dek-wrap")          // purpose label → domain separation
 || u16be(version)
 || field(vaultId)                   // 16 bytes, authenticated raw
 || field(ascii kdf.algo)            // "argon2id"
 || field(salt)                      // 16 bytes
 || u32be(m) || u32be(t) || u32be(p) // KDF params authenticated HERE ONLY

AAD_vault =
    MAGIC
 || field(ascii "vault-data")        // different label → a dek-wrap blob can never validate as a vault blob
 || u16be(version)
 || field(vaultId)                   // binds payload to the same file as the wrapper
                                      // NO kdf params → password change stays wrap-only
```

`vaultId` in both AADs binds the two ciphertexts to the same file so they cannot be spliced across vaults. The purpose labels give cross-protocol domain separation.

## 8. Byte Fixtures (test vectors)

Inputs: `version=1`, `vaultId = 00..0F`, `salt = 10..1F`, `algo="argon2id"`, `m=65536`, `t=3`, `p=1`.

**`AAD_dekwrap` (82 bytes):**
```
50 4D 56 31
00 00 00 08 64 65 6B 2D 77 72 61 70
00 01
00 00 00 10 00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F
00 00 00 08 61 72 67 6F 6E 32 69 64
00 00 00 10 10 11 12 13 14 15 16 17 18 19 1A 1B 1C 1D 1E 1F
00 01 00 00
00 00 00 03
00 00 00 01
```

**`AAD_vault` (40 bytes):**
```
50 4D 56 31
00 00 00 0A 76 61 75 6C 74 2D 64 61 74 61
00 01
00 00 00 10 00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F
```

Both AAD builders ship with these fixtures as frozen unit tests, so any accidental change to the layout fails CI.

## 9. Save Procedure & Durability

Atomic, crash-safe save (vault write and password change both use it):

1. Create a **uniquely-named temp file in the same directory** with `O_EXCL` (exclusive create) and **restrictive permissions** (`0600`).
2. Write ciphertext → `fsync(file)` → `close(file)`.
3. `rename(temp, vault.json)` — atomic replacement on a single filesystem.
4. `fsync(parent directory)` where supported.
5. Saves are **serialized** (no concurrent writers).

> **Atomic replacement ≠ power-loss durability.** `rename()` gives atomicity; on Linux, persisting the directory entry across a power loss additionally requires the parent-directory `fsync` in step 4. These are distinct guarantees and both are implemented.

## 10. Password Generator

- CSPRNG only (`crypto.randomBytes`), with **rejection sampling** to avoid modulo bias.
- Configurable length (default 20) and character classes (lower/upper/digits/symbols), with a guarantee of at least one from each selected class.

## 11. Threat Model & Boundaries

**Protects against:** offline attacker with the vault file but not the master password (must brute-force Argon2id); tampering with any authenticated field (fails GCM auth); cross-ciphertext splicing (domain-separated AADs + vaultId binding); vault corruption from crash/failed save (atomic rename).

**Explicitly does NOT protect against:**
- **No rollback / anti-replay protection.** `vaultId` binds the wrapper to its payload, but it does **not** stop an attacker from replacing the entire file or replaying an *older but validly-signed* snapshot. Reverting to a prior vault state is undetectable by design in this MVP.
- **Old backups survive a password change.** Because the DEK is unchanged, anyone holding an *old* vault file plus the *old* master password can still decrypt it. A password change protects the *current* file only.
- A compromised live OS (keylogger, memory scraper).
- Whole-vault encryption still leaks the **approximate total vault size**.

## 12. Test Matrix

**Validation (must fail *before* any key derivation):**
- Unsupported `version` or MAGIC mismatch
- Malformed base64 / wrong field lengths / missing fields
- KDF params outside bounds; file over size cap
- Non-integer / negative / out-of-range `version`/`m`/`t`/`p`

**Authentication (valid-shaped input, must fail at GCM tag verify):**
- Modified `salt` of correct length → DEK unwrap auth fails
- Flipped byte in `wrappedDek.ct` or `vault.ct` → auth fails
- `vaultId` changed in one AAD but not the other → auth fails
- **Never** use any decrypted output before the tag verifies

**Password change:**
- New password unlocks the updated vault
- Old password **fails** on the updated vault
- Interrupted/failed save leaves the **existing** vault intact

**Durability:**
- Kill between temp-write and `rename` → original vault intact and openable
- Entries round-trip (add → save → reload → decrypt → identical)

---

*Next: implement the vault core module (headless, fixture-driven) → IPC + sender validation → minimal renderer UI. Packet sniffer and malware-behavior-simulator specs to follow as separate docs.*
