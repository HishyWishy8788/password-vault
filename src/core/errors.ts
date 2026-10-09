/**
 * Error taxonomy for the vault core.
 *
 * The distinction is deliberate and tested (see DESIGN.md §12):
 *  - ValidationError is thrown for structural/format/bounds problems detected
 *    *before* any key derivation or decryption (unknown version, bad base64,
 *    wrong field lengths, out-of-range KDF params, oversized file, bad integers).
 *  - AuthError is thrown only when an AES-256-GCM authentication tag fails to
 *    verify. Reaching an AuthError means the input was structurally valid but
 *    either the password was wrong or an authenticated byte was tampered with.
 *
 * Decrypted output is never returned to a caller unless the tag verified.
 */

/** Structural / format / bounds failure, detected before any crypto work. */
export class ValidationError extends Error {
  override readonly name = "ValidationError";
  constructor(message: string) {
    super(message);
  }
}

/** AES-256-GCM authentication failure (wrong password or tampered ciphertext). */
export class AuthError extends Error {
  override readonly name = "AuthError";
  constructor(message = "authentication failed") {
    super(message);
  }
}
