/**
 * AES-256-GCM authenticated encryption via node:crypto (DESIGN.md §5).
 *
 * The on-disk `ct` field is ciphertext followed by the 16-byte GCM tag.
 * Decryption sets the AAD and tag before finalizing; a tag mismatch throws
 * AuthError and no plaintext is returned.
 */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { LEN } from "./constants.js";
import { AuthError, ValidationError } from "./errors.js";

export interface SealedBox {
  readonly nonce: Buffer; // 12 bytes
  readonly ct: Buffer; // ciphertext || 16-byte tag
}

/** Encrypt `plaintext` under `key` with the given `aad`. Generates a fresh nonce. */
export function seal(key: Buffer, plaintext: Buffer, aad: Buffer): SealedBox {
  if (key.length !== LEN.kek) {
    throw new ValidationError(`key must be ${LEN.kek} bytes`);
  }
  const nonce = randomBytes(LEN.nonce);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: LEN.tag });
  cipher.setAAD(aad, { plaintextLength: plaintext.length });
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { nonce, ct: Buffer.concat([body, tag]) };
}

/**
 * Decrypt a sealed box under `key` with the given `aad`.
 * Throws ValidationError for structural problems (bad lengths) and AuthError if
 * authentication fails. Returns plaintext only after the tag verifies.
 */
export function open(key: Buffer, box: SealedBox, aad: Buffer): Buffer {
  if (key.length !== LEN.kek) {
    throw new ValidationError(`key must be ${LEN.kek} bytes`);
  }
  if (box.nonce.length !== LEN.nonce) {
    throw new ValidationError(`nonce must be ${LEN.nonce} bytes`);
  }
  if (box.ct.length < LEN.tag) {
    throw new ValidationError("ciphertext shorter than auth tag");
  }
  const body = box.ct.subarray(0, box.ct.length - LEN.tag);
  const tag = box.ct.subarray(box.ct.length - LEN.tag);
  const decipher = createDecipheriv("aes-256-gcm", key, box.nonce, { authTagLength: LEN.tag });
  decipher.setAAD(aad, { plaintextLength: body.length });
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    // node throws a generic error on tag mismatch; normalize to AuthError.
    throw new AuthError();
  }
}
