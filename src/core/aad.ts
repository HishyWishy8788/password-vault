/**
 * AAD builders (DESIGN.md §7).
 *
 * AAD_dekwrap authenticates: MAGIC, "dek-wrap", version, vaultId, kdf.algo,
 *   salt, and the KDF params (m, t, p) — the params are authenticated HERE ONLY.
 * AAD_vault authenticates: MAGIC, "vault-data", version, vaultId — and
 *   deliberately NOT the KDF params, so a password change stays wrap-only.
 *
 * The purpose labels give cross-protocol domain separation: a dek-wrap
 * ciphertext can never validate as a vault ciphertext. vaultId in both binds
 * the two ciphertexts to the same file.
 */

import { MAGIC, LABEL_DEK_WRAP, LABEL_VAULT, KDF_ALGO } from "./constants.js";
import { field, u16be, u32be, utf8 } from "./encoding.js";

export interface KdfParams {
  readonly algo: typeof KDF_ALGO;
  readonly salt: Buffer; // 16 bytes
  readonly m: number; // KiB
  readonly t: number;
  readonly p: number;
}

/** AAD for wrapping/unwrapping the DEK under the KEK. */
export function buildDekWrapAad(version: number, vaultId: Buffer, kdf: KdfParams): Buffer {
  return Buffer.concat([
    MAGIC,
    field(utf8(LABEL_DEK_WRAP)),
    u16be(version, "version"),
    field(vaultId),
    field(utf8(kdf.algo)),
    field(kdf.salt),
    u32be(kdf.m, "kdf.m"),
    u32be(kdf.t, "kdf.t"),
    u32be(kdf.p, "kdf.p"),
  ]);
}

/** AAD for encrypting/decrypting the vault payload under the DEK. */
export function buildVaultAad(version: number, vaultId: Buffer): Buffer {
  return Buffer.concat([
    MAGIC,
    field(utf8(LABEL_VAULT)),
    u16be(version, "version"),
    field(vaultId),
  ]);
}
