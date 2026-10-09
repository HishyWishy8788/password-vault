/**
 * On-disk vault file format: parse + strict validation + serialize (DESIGN.md §6).
 *
 * All structural validation happens here, before any key derivation or decrypt.
 * MAGIC is never stored; `version` is the on-disk discriminator and is checked.
 */

import { KDF_ALGO, LEN, MAX_FILE_BYTES, VERSION } from "./constants.js";
import { ValidationError } from "./errors.js";
import type { SealedBox } from "./aead.js";
import type { KdfParams } from "./aad.js";

export interface VaultFile {
  readonly version: number;
  readonly vaultId: Buffer; // 16 bytes
  readonly kdf: KdfParams;
  readonly wrappedDek: SealedBox;
  readonly vault: SealedBox;
}

const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Strictly decode canonical base64 of an exact byte length. */
function decodeB64(value: unknown, label: string, expectedLen?: number): Buffer {
  if (typeof value !== "string" || !B64.test(value)) {
    throw new ValidationError(`${label} is not valid base64`);
  }
  const buf = Buffer.from(value, "base64");
  // Reject non-canonical encodings (e.g. missing padding) by round-tripping.
  if (buf.toString("base64") !== value) {
    throw new ValidationError(`${label} is not canonical base64`);
  }
  if (expectedLen !== undefined && buf.length !== expectedLen) {
    throw new ValidationError(`${label} must be ${expectedLen} bytes, got ${buf.length}`);
  }
  return buf;
}

function asObject(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ValidationError(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function decodeBox(value: unknown, label: string): SealedBox {
  const o = asObject(value, label);
  const nonce = decodeB64(o["nonce"], `${label}.nonce`, LEN.nonce);
  const ct = decodeB64(o["ct"], `${label}.ct`); // variable length, >= tag checked at open()
  if (ct.length < LEN.tag) {
    throw new ValidationError(`${label}.ct shorter than auth tag`);
  }
  return { nonce, ct };
}

/** Parse and structurally validate a raw vault file buffer. Throws ValidationError. */
export function parseVaultFile(raw: Buffer): VaultFile {
  if (raw.length > MAX_FILE_BYTES) {
    throw new ValidationError(`vault file exceeds ${MAX_FILE_BYTES} bytes`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new ValidationError("vault file is not valid JSON");
  }
  const o = asObject(json, "vault file");

  if (o["version"] !== VERSION) {
    throw new ValidationError(`unsupported version: ${String(o["version"])}`);
  }
  const vaultId = decodeB64(o["vaultId"], "vaultId", LEN.vaultId);

  const kdfObj = asObject(o["kdf"], "kdf");
  if (kdfObj["algo"] !== KDF_ALGO) {
    throw new ValidationError(`unsupported kdf algo: ${String(kdfObj["algo"])}`);
  }
  const salt = decodeB64(kdfObj["salt"], "kdf.salt", LEN.salt);
  for (const k of ["m", "t", "p"] as const) {
    if (typeof kdfObj[k] !== "number" || !Number.isInteger(kdfObj[k])) {
      throw new ValidationError(`kdf.${k} must be an integer`);
    }
  }
  // Bounds are enforced in validateKdfParams() at derivation time; shape only here.
  const kdf: KdfParams = {
    algo: KDF_ALGO,
    salt,
    m: kdfObj["m"] as number,
    t: kdfObj["t"] as number,
    p: kdfObj["p"] as number,
  };

  return {
    version: VERSION,
    vaultId,
    kdf,
    wrappedDek: decodeBox(o["wrappedDek"], "wrappedDek"),
    vault: decodeBox(o["vault"], "vault"),
  };
}

/** Serialize a VaultFile to the canonical JSON byte buffer. */
export function serializeVaultFile(vf: VaultFile): Buffer {
  const obj = {
    version: vf.version,
    vaultId: vf.vaultId.toString("base64"),
    kdf: {
      algo: vf.kdf.algo,
      salt: vf.kdf.salt.toString("base64"),
      m: vf.kdf.m,
      t: vf.kdf.t,
      p: vf.kdf.p,
    },
    wrappedDek: {
      nonce: vf.wrappedDek.nonce.toString("base64"),
      ct: vf.wrappedDek.ct.toString("base64"),
    },
    vault: {
      nonce: vf.vault.nonce.toString("base64"),
      ct: vf.vault.ct.toString("base64"),
    },
  };
  return Buffer.from(JSON.stringify(obj, null, 2) + "\n", "utf8");
}
