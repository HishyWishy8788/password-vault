import { describe, expect, it } from "vitest";
import { generatePassword } from "../src/core/generator.js";
import { ValidationError } from "../src/core/errors.js";

describe("password generator", () => {
  it("honors the requested length", () => {
    for (const len of [8, 16, 20, 64]) {
      expect(generatePassword({ length: len })).toHaveLength(len);
    }
  });

  it("includes at least one char from each active class", () => {
    for (let i = 0; i < 200; i++) {
      const pw = generatePassword({ length: 12, lower: true, upper: true, digits: true, symbols: true });
      expect(/[a-z]/.test(pw)).toBe(true);
      expect(/[A-Z]/.test(pw)).toBe(true);
      expect(/[0-9]/.test(pw)).toBe(true);
      expect(/[!@#$%^&*()\-_=+[\]{};:,.?/]/.test(pw)).toBe(true);
    }
  });

  it("excludes disabled classes", () => {
    for (let i = 0; i < 100; i++) {
      const pw = generatePassword({ length: 24, symbols: false, upper: false });
      expect(/[A-Z]/.test(pw)).toBe(false);
      expect(/[!@#$%^&*()\-_=+[\]{};:,.?/]/.test(pw)).toBe(false);
    }
  });

  it("rejects impossible requests", () => {
    expect(() => generatePassword({ length: 2 })).toThrow(ValidationError);
    expect(() =>
      generatePassword({ lower: false, upper: false, digits: false, symbols: false }),
    ).toThrow(ValidationError);
  });

  it("produces distinct values (not obviously broken RNG)", () => {
    const set = new Set(Array.from({ length: 50 }, () => generatePassword({ length: 20 })));
    expect(set.size).toBe(50);
  });
});
