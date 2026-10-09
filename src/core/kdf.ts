/**
 * Argon2id key derivation via hash-wasm (DESIGN.md §4, §5).
 *
 * Pure-WASM is a deliberate choice: identical cross-OS packaging, no native
 * rebuild against Electron's ABI, no dependence on the bundled Node version.
 *
 * Key derivations are serialized (one at a time) to bound peak memory use, per
 * the MVP resource policy.
 */

import { argon2id } from "hash-wasm";
import { KDF_ALGO, KDF_BOUNDS, LEN } from "./constants.js";
import { assertUint } from "./encoding.js";
import { ValidationError } from "./errors.js";
import type { KdfParams } from "./aad.js";

/** Validate KDF params against accepted bounds (throws ValidationError). */
export function validateKdfParams(kdf: {
  algo: string;
  salt: Buffer;
  m: number;
  t: number;
  p: number;
}): asserts kdf is KdfParams {
  if (kdf.algo !== KDF_ALGO) {
    throw new ValidationError(`unsupported kdf algo: ${String(kdf.algo)}`);
  }
  if (!Buffer.isBuffer(kdf.salt) || kdf.salt.length !== LEN.salt) {
    throw new ValidationError(`salt must be ${LEN.salt} bytes`);
  }
  assertUint(kdf.m, 32, "kdf.m");
  assertUint(kdf.t, 32, "kdf.t");
  assertUint(kdf.p, 32, "kdf.p");
  const checks: Array<[keyof typeof KDF_BOUNDS, number]> = [
    ["m", kdf.m],
    ["t", kdf.t],
    ["p", kdf.p],
  ];
  for (const [name, value] of checks) {
    const { min, max } = KDF_BOUNDS[name];
    if (value < min || value > max) {
      throw new ValidationError(`kdf.${name}=${value} out of bounds [${min}, ${max}]`);
    }
  }
}

// Serialize derivations so two unlocks can never run Argon2id concurrently.
let chain: Promise<unknown> = Promise.resolve();

/** Derive the 32-byte KEK from the master password and validated KDF params. */
export async function deriveKek(password: string, kdf: KdfParams): Promise<Buffer> {
  validateKdfParams(kdf);
  const run = async (): Promise<Buffer> => {
    const out = await argon2id({
      password,
      salt: kdf.salt,
      parallelism: kdf.p,
      iterations: kdf.t,
      memorySize: kdf.m, // KiB
      hashLength: LEN.kek,
      outputType: "binary",
    });
    return Buffer.from(out);
  };
  const result = chain.then(run, run);
  // Keep the chain alive but never let a rejection poison later derivations.
  chain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
