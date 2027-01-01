import { describe, expect, it } from "vitest";
import {
  validateChangePassword,
  validateEntryAdd,
  validateEntryUpdate,
  validateGenerate,
  validateId,
  validateMasterPassword,
} from "../src/ipc/validate.js";
import { ValidationError } from "../src/core/errors.js";

describe("IPC argument validation", () => {
  it("master password must be a non-empty string", () => {
    expect(validateMasterPassword({ masterPassword: "x" }).masterPassword).toBe("x");
    expect(() => validateMasterPassword({ masterPassword: "" })).toThrow(ValidationError);
    expect(() => validateMasterPassword({ masterPassword: 123 })).toThrow(ValidationError);
    expect(() => validateMasterPassword(null)).toThrow(ValidationError);
  });

  it("entry add requires all string fields under an `input` object", () => {
    const good = { input: { title: "t", username: "u", password: "p", url: "", notes: "" } };
    expect(validateEntryAdd(good).input.title).toBe("t");
    expect(() => validateEntryAdd({ input: { title: "t" } })).toThrow(ValidationError);
    expect(() => validateEntryAdd({})).toThrow(ValidationError);
  });

  it("entry update rejects unknown fields and empty patches", () => {
    expect(validateEntryUpdate({ id: "a", patch: { title: "new" } }).patch.title).toBe("new");
    expect(() => validateEntryUpdate({ id: "a", patch: { evil: "x" } })).toThrow(ValidationError);
    expect(() => validateEntryUpdate({ id: "a", patch: {} })).toThrow(ValidationError);
    expect(() => validateEntryUpdate({ id: "", patch: { title: "x" } })).toThrow(ValidationError);
  });

  it("id must be a non-empty string", () => {
    expect(validateId({ id: "abc" }).id).toBe("abc");
    expect(() => validateId({ id: "" })).toThrow(ValidationError);
  });

  it("change password requires both fields", () => {
    expect(validateChangePassword({ current: "a", next: "a new master password" })).toEqual({ current: "a", next: "a new master password" });
    expect(() => validateChangePassword({ current: "a", next: "" })).toThrow(ValidationError);
  });

  it("generate options are bounds-checked", () => {
    expect(validateGenerate(undefined).options).toEqual({});
    expect(validateGenerate({ options: { length: 20, symbols: false } }).options).toEqual({
      length: 20,
      symbols: false,
    });
    expect(() => validateGenerate({ options: { length: 1 } })).toThrow(ValidationError);
    expect(() => validateGenerate({ options: { length: 99999 } })).toThrow(ValidationError);
    expect(() => validateGenerate({ options: { lower: "yes" } })).toThrow(ValidationError);
  });
});
