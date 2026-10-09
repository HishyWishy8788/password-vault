/**
 * Canonical byte-encoding primitives for AAD construction (DESIGN.md §7).
 *
 * Every variable-length field is length-prefixed with a big-endian u32 so that
 * concatenation is unambiguous. Integers are packed at fixed width, big-endian.
 * Strict integer validation runs before any packing: we reject fractions,
 * negatives, non-integers, and values that would silently truncate.
 */

import { ValidationError } from "./errors.js";

/** Assert `n` is a non-negative integer that fits in `bits`, else ValidationError. */
export function assertUint(n: number, bits: 16 | 32, label: string): void {
  if (typeof n !== "number" || !Number.isInteger(n)) {
    throw new ValidationError(`${label} must be an integer, got ${String(n)}`);
  }
  if (n < 0) {
    throw new ValidationError(`${label} must be non-negative, got ${n}`);
  }
  const max = bits === 16 ? 0xffff : 0xffff_ffff;
  if (n > max) {
    throw new ValidationError(`${label} exceeds u${bits} range: ${n}`);
  }
}

/** Big-endian unsigned 16-bit integer. */
export function u16be(n: number, label = "u16"): Buffer {
  assertUint(n, 16, label);
  const b = Buffer.allocUnsafe(2);
  b.writeUInt16BE(n, 0);
  return b;
}

/** Big-endian unsigned 32-bit integer. */
export function u32be(n: number, label = "u32"): Buffer {
  assertUint(n, 32, label);
  const b = Buffer.allocUnsafe(4);
  b.writeUInt32BE(n, 0);
  return b;
}

/** Length-prefixed field: u32be(length) || bytes. */
export function field(bytes: Buffer): Buffer {
  return Buffer.concat([u32be(bytes.length, "field length"), bytes]);
}

/** ASCII/UTF-8 string to bytes. */
export function utf8(s: string): Buffer {
  return Buffer.from(s, "utf8");
}
