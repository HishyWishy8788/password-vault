/**
 * Locked constants and resource limits (DESIGN.md §5, §6, §7).
 *
 * MAGIC is a constant used ONLY when constructing AAD. It is never stored in or
 * read from the JSON file; the file carries a numeric `version` that is validated
 * on parse.
 */

/** AAD format/domain tag. ascii("PMV1") = 50 4D 56 31. */
export const MAGIC = Buffer.from("PMV1", "ascii");

/** Only supported on-disk format version. */
export const VERSION = 1 as const;

/** Domain-separation purpose labels for the two AADs. */
export const LABEL_DEK_WRAP = "dek-wrap" as const;
export const LABEL_VAULT = "vault-data" as const;

/** Only supported KDF algorithm. */
export const KDF_ALGO = "argon2id" as const;

/** Fixed byte lengths (locked). */
export const LEN = {
  dek: 32, // AES-256 data-encryption key
  kek: 32, // Argon2id-derived key-encryption key
  vaultId: 16,
  salt: 16,
  nonce: 12, // GCM nonce (independent per ciphertext)
  tag: 16, // GCM authentication tag
} as const;

/** Default Argon2id parameters to benchmark around (memory in KiB). */
export const KDF_DEFAULTS = { m: 65536, t: 3, p: 1 } as const; // 64 MiB

/**
 * Accepted bounds on load (MVP application choices, not universal recommendations).
 * Memory ceiling is 256 MiB (262144 KiB); key derivation is serialized elsewhere.
 */
export const KDF_BOUNDS = {
  m: { min: 19456, max: 262144 }, // KiB  (19 MiB .. 256 MiB)
  t: { min: 1, max: 10 },
  p: { min: 1, max: 4 },
} as const;

/** Reject any vault file larger than this when loading. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB
