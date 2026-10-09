/**
 * Password generator (DESIGN.md §10).
 *
 * CSPRNG only (crypto.randomBytes), with rejection sampling to avoid modulo
 * bias. Guarantees at least one character from each selected class.
 */

import { randomBytes } from "node:crypto";
import { ValidationError } from "./errors.js";

export interface GenerateOptions {
  length?: number;
  lower?: boolean;
  upper?: boolean;
  digits?: boolean;
  symbols?: boolean;
}

const CLASSES = {
  lower: "abcdefghijklmnopqrstuvwxyz",
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  symbols: "!@#$%^&*()-_=+[]{};:,.?/",
} as const;

/** Uniform random integer in [0, max) via rejection sampling (no modulo bias). */
function randIntBelow(max: number): number {
  if (max <= 0) throw new ValidationError("max must be positive");
  if (max === 1) return 0;
  // Largest multiple of `max` that fits in a byte; reject bytes above it.
  const limit = 256 - (256 % max);
  for (;;) {
    const b = randomBytes(1)[0]!;
    if (b < limit) return b % max;
  }
}

/** Fisher–Yates shuffle using the unbiased sampler. */
function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randIntBelow(i + 1);
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

/** Generate a password from the selected character classes. */
export function generatePassword(opts: GenerateOptions = {}): string {
  const length = opts.length ?? 20;
  if (!Number.isInteger(length) || length < 4) {
    throw new ValidationError("length must be an integer >= 4");
  }
  // Default: every class is on unless the caller explicitly disables it.
  const active = (["lower", "upper", "digits", "symbols"] as const).filter((k) => opts[k] ?? true);
  if (active.length === 0) {
    throw new ValidationError("at least one character class must be enabled");
  }
  if (length < active.length) {
    throw new ValidationError(`length ${length} too short to include all ${active.length} classes`);
  }

  const pool = active.map((k) => CLASSES[k]).join("");
  const chars: string[] = [];
  // One guaranteed character from each active class.
  for (const k of active) {
    const set = CLASSES[k];
    chars.push(set[randIntBelow(set.length)]!);
  }
  // Fill the rest from the combined pool.
  while (chars.length < length) {
    chars.push(pool[randIntBelow(pool.length)]!);
  }
  return shuffle(chars).join("");
}
