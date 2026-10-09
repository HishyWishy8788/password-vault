# Checkpoint 1 — Headless Vault Core

**Status:** Complete. Electron-independent vault core implemented and tested. Ready for review before IPC + UI.

## What was built

A TypeScript vault core with **no dependency on Electron, IPC, or any UI** — the security engine in isolation, so it can be reasoned about and tested on its own.

| Module | Responsibility |
|--------|----------------|
| `src/core/encoding.ts` | Canonical length-prefixed byte encoding + strict integer checks (no fractions/negatives/truncation) |
| `src/core/aad.ts` | The two AAD builders (domain-separated; KDF params authenticated in the wrapper only) |
| `src/core/constants.ts` | Locked lengths, limits, MAGIC, labels, KDF bounds (256 MiB ceiling) |
| `src/core/kdf.ts` | Argon2id via `hash-wasm`, param bounds validation, **serialized** derivations |
| `src/core/aead.ts` | AES-256-GCM seal/open; tag failure → `AuthError`, plaintext withheld |
| `src/core/format.ts` | Strict file parse/validate/serialize (version, canonical base64, lengths, size cap) |
| `src/core/atomicSave.ts` | O_EXCL temp (0600) → fsync → rename → dir fsync |
| `src/core/generator.ts` | CSPRNG password generator, rejection sampling (no modulo bias) |
| `src/core/vault.ts` | `VaultCore`: create / unlock / lock / changePassword / entry CRUD, serialized atomic saves |

## Verification against the spec

- **AAD fixtures** (DESIGN.md §8) pass byte-for-byte: `AAD_dekwrap` = 82 bytes, `AAD_vault` = 40 bytes, exact hex asserted.
- **Validation vs. authentication** split is tested and holds:
  - *Validation* (before any key derivation): unsupported version, out-of-bounds KDF memory, malformed base64 → `ValidationError`.
  - *Authentication* (GCM tag verify): wrong password, tampered salt (valid length), flipped ciphertext byte → `AuthError`.
- **Password change** is wrap-only: new password unlocks, old password fails, entries preserved, and the vault payload ciphertext is **byte-identical** before/after (asserted).
- **Durability:** a failed save leaves the previous vault byte-identical and openable; no `.tmp` files remain after a normal save.
- **20/20 tests pass.** See `CHECKPOINT-1-TEST-RESULTS.md`.

## Known boundaries (carried from DESIGN.md §11)

- No rollback/anti-replay protection; old backups survive a password change.
- Whole-vault encryption leaks approximate total size.
- Does not defend against a compromised live OS.

## Next (after review)

1. IPC layer with **sender validation** + a narrow preload bridge.
2. Renderer UI (contextIsolation on, nodeIntegration off, sandbox on).
3. Then: scope the packet sniffer (project #2).

## Note on toolchain

Homebrew `node@25.4.0` on this machine is broken (missing `libsimdjson.29.dylib`); the working `/usr/local/bin/node` v24.15.0 was used instead. If you want the Homebrew Node fixed, `brew reinstall node` (or `brew install simdjson && brew link`) should relink it — left untouched for now.
