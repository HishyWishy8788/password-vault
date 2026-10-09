# Checkpoint 1 — Core Review

Self-review of the headless vault core against the requested focus areas. Each
item states what was inspected and the outcome. Two issues were found and fixed;
the rest verified as correct.

## 1. vault + atomicSave — failure semantics

**Finding (FIXED): in-memory state diverged from disk on a failed save.**
`addEntry` / `updateEntry` / `deleteEntry` mutated `#plaintext.entries` *before*
calling `#persist`. On a save failure the on-disk file was correctly preserved
(atomic rename not reached), but the in-memory array kept the change — so memory
and disk disagreed.
*Fix:* all three now build a **new** entries array, persist, and commit only on
success via `#commit()`, which restores the previous array reference on any
error. Regression test added (remove the dir → `addEntry` fails → in-memory
entry count unchanged).

**Verified: pre-replacement vs post-replacement failures are distinguished**
(`atomicSave.ts`, now explicitly commented):
- *Pre-replacement* (temp create/write/fsync, and the rename itself): a throw
  leaves the destination holding the OLD contents; temp is unlinked; caller rolls
  back. On-disk vault = previous good version.
- *Post-replacement* (directory fsync): the rename already **committed** the new
  file, so a dir-fsync failure is swallowed, never reported as a save failure and
  never rolled back. Directory fsync is durability-only (power loss on Linux);
  atomicity holds without it.

## 2. aead + format

- **Fresh nonce per encryption:** `seal()` calls `randomBytes(12)` on every
  invocation; nonces are never reused or derived. ✓
- **Exact tag length:** `authTagLength: 16` set on both cipher and decipher;
  `open()` splits exactly the trailing 16 bytes as the tag. ✓
- **No plaintext used before authentication:** `open()` returns
  `Buffer.concat([update, final])`; a GCM tag mismatch throws in `final()`,
  which is caught and converted to `AuthError`, so **no plaintext is ever
  returned to a caller unless the tag verified.** (Note: streaming GCM does
  compute candidate plaintext in memory during `update()` before `final()`
  authenticates — unavoidable with the Node streaming API — but it is never
  surfaced on failure.) ✓
- **Strict size/encoding checks (`format.ts`):** 10 MiB file cap; JSON parse
  guarded; `version === 1` enforced; canonical base64 (round-trip check rejects
  non-canonical/missing padding); exact byte lengths for nonce/vaultId/salt;
  `ct` length ≥ tag. KDF `m/t/p` checked as integers at parse, bounds enforced at
  derivation. ✓

## 3. kdf

- **Bounds checked before allocation:** `deriveKek()` runs `validateKdfParams()`
  (algo, salt length, integer + range checks against the 256 MiB ceiling)
  *before* calling `argon2id`, so an out-of-range memory cost is rejected before
  any large allocation. ✓
- **Serialized derivations:** a promise chain ensures only one `argon2id` runs at
  a time (bounds peak memory). ✓
- **A failed derivation doesn't block later attempts:** the chain continues via
  `then(run, run)` and is reset to a resolved promise regardless of outcome, so a
  rejection never poisons subsequent derivations. ✓

## 4. Locking / memory hygiene

- `lock()` zeroes the owned DEK buffer and drops all references. The doc comment
  now states plainly that this is **not** secure erasure: entry passwords and
  decrypted JSON are immutable JS strings that cannot be overwritten, and
  transient buffers (KEK, decrypted payload) plus V8-internal copies are
  reclaimed only when GC runs. No claim of guaranteed wiping. ✓ (documented
  limitation, not fixable in JS)

## Status

21/21 tests pass (see `CHECKPOINT-1-TEST-RESULTS.md`). Core is ready for the IPC
layer: narrow operations, sender/frame validation, runtime argument validation,
and locked-state checks enforced in the main process.
