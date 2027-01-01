/**
 * Runtime argument validation for IPC payloads (DESIGN.md §4).
 *
 * The renderer is treated as untrusted: every payload crossing the boundary is
 * validated here in the main process before reaching VaultCore. Pure functions,
 * no Electron dependency, fully unit-testable. All failures are ValidationError.
 */

import { ValidationError } from "../core/errors.js";
import { masterPasswordProblem } from "../core/masterPassword.js";
import type { EntryInput } from "../core/vault.js";
import type { EntryPatch } from "./contract.js";
import type { GenerateOptions } from "../core/generator.js";

// Generous caps that still bound memory and reject obviously abusive payloads.
const MAX_FIELD = 4096;
const MAX_NOTES = 65536;
const MAX_PASSWORD = 1024;

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ValidationError(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function str(value: unknown, label: string, max: number, { allowEmpty = true } = {}): string {
  if (typeof value !== "string") throw new ValidationError(`${label} must be a string`);
  if (!allowEmpty && value.length === 0) throw new ValidationError(`${label} must not be empty`);
  if (value.length > max) throw new ValidationError(`${label} exceeds ${max} characters`);
  return value;
}

export function validateMasterPassword(payload: unknown): { masterPassword: string } {
  const o = asRecord(payload, "payload");
  return { masterPassword: str(o["masterPassword"], "masterPassword", MAX_PASSWORD, { allowEmpty: false }) };
}

/** As validateMasterPassword, plus the strength rule for a newly chosen one. */
export function validateNewMasterPassword(payload: unknown): { masterPassword: string } {
  const result = validateMasterPassword(payload);
  assertAcceptable(result.masterPassword);
  return result;
}

function assertAcceptable(password: string): void {
  const problem = masterPasswordProblem(password);
  if (problem !== null) throw new ValidationError(problem);
}

export function validateChangePassword(payload: unknown): { current: string; next: string } {
  const o = asRecord(payload, "payload");
  const current = str(o["current"], "current", MAX_PASSWORD, { allowEmpty: false });
  const next = str(o["next"], "next", MAX_PASSWORD, { allowEmpty: false });
  assertAcceptable(next);
  return { current, next };
}

export function validateId(payload: unknown): { id: string } {
  const o = asRecord(payload, "payload");
  return { id: str(o["id"], "id", 256, { allowEmpty: false }) };
}

function validateEntryFields(o: Record<string, unknown>): EntryInput {
  return {
    title: str(o["title"], "title", MAX_FIELD),
    username: str(o["username"], "username", MAX_FIELD),
    password: str(o["password"], "password", MAX_PASSWORD),
    url: str(o["url"], "url", MAX_FIELD),
    notes: str(o["notes"], "notes", MAX_NOTES),
  };
}

export function validateEntryAdd(payload: unknown): { input: EntryInput } {
  const o = asRecord(payload, "payload");
  return { input: validateEntryFields(asRecord(o["input"], "input")) };
}

export function validateEntryUpdate(payload: unknown): { id: string; patch: EntryPatch } {
  const o = asRecord(payload, "payload");
  const id = str(o["id"], "id", 256, { allowEmpty: false });
  const raw = asRecord(o["patch"], "patch");
  const patch: EntryPatch = {};
  const caps: Record<string, number> = {
    title: MAX_FIELD,
    username: MAX_FIELD,
    password: MAX_PASSWORD,
    url: MAX_FIELD,
    notes: MAX_NOTES,
  };
  for (const key of Object.keys(raw)) {
    if (!(key in caps)) throw new ValidationError(`patch has unknown field: ${key}`);
    (patch as Record<string, string>)[key] = str(raw[key], `patch.${key}`, caps[key]!);
  }
  if (Object.keys(patch).length === 0) throw new ValidationError("patch must change at least one field");
  return { id, patch };
}

export function validateGenerate(payload: unknown): { options: GenerateOptions } {
  const o = asRecord(payload ?? {}, "payload");
  const raw = o["options"];
  if (raw === undefined) return { options: {} };
  const opts = asRecord(raw, "options");
  const result: GenerateOptions = {};
  if ("length" in opts) {
    const len = opts["length"];
    if (typeof len !== "number" || !Number.isInteger(len) || len < 4 || len > 4096) {
      throw new ValidationError("options.length must be an integer in [4, 4096]");
    }
    result.length = len;
  }
  for (const flag of ["lower", "upper", "digits", "symbols"] as const) {
    if (flag in opts) {
      if (typeof opts[flag] !== "boolean") throw new ValidationError(`options.${flag} must be a boolean`);
      result[flag] = opts[flag] as boolean;
    }
  }
  return { options: result };
}
