/**
 * VaultService — the validated, UI-facing façade over VaultCore (DESIGN.md §4).
 *
 * Runs in the main process. Validates every argument, enforces locked-state
 * rules, and returns only the fields the current action needs (listings never
 * include passwords; a reveal is an explicit, separate operation). No Electron
 * dependency, so the whole boundary logic is unit-testable.
 */

import { existsSync } from "node:fs";
import { generatePassword } from "../core/generator.js";
import { VaultCore, type EntryMetadata, type VaultEntry } from "../core/vault.js";
import type { EntryPatch, VaultStatus } from "./contract.js";
import {
  validateChangePassword,
  validateEntryAdd,
  validateEntryUpdate,
  validateGenerate,
  validateId,
  validateMasterPassword,
} from "./validate.js";
import { ValidationError } from "../core/errors.js";

function stripSecret(e: VaultEntry): EntryMetadata {
  const { password: _password, ...meta } = e;
  void _password;
  return meta;
}

export class VaultService {
  readonly #core: VaultCore;
  readonly #path: string;

  constructor(path: string, core = new VaultCore(path)) {
    this.#path = path;
    this.#core = core;
  }

  status(): VaultStatus {
    return { exists: existsSync(this.#path), unlocked: this.#core.isUnlocked };
  }

  async create(payload: unknown): Promise<void> {
    if (existsSync(this.#path)) throw new ValidationError("a vault already exists");
    const { masterPassword } = validateMasterPassword(payload);
    await this.#core.create(masterPassword);
  }

  async unlock(payload: unknown): Promise<void> {
    if (!existsSync(this.#path)) throw new ValidationError("no vault to unlock");
    if (this.#core.isUnlocked) throw new ValidationError("vault is already unlocked");
    const { masterPassword } = validateMasterPassword(payload);
    await this.#core.unlock(masterPassword);
  }

  lock(): void {
    this.#core.lock();
  }

  async changePassword(payload: unknown): Promise<void> {
    const { current, next } = validateChangePassword(payload);
    await this.#core.changePassword(current, next);
  }

  listEntries(): EntryMetadata[] {
    return this.#core.listEntries(); // VaultCore throws if locked; already metadata-only
  }

  revealEntry(payload: unknown): VaultEntry {
    const { id } = validateId(payload);
    return this.#core.revealEntry(id);
  }

  async addEntry(payload: unknown): Promise<EntryMetadata> {
    const { input } = validateEntryAdd(payload);
    return stripSecret(await this.#core.addEntry(input));
  }

  async updateEntry(payload: unknown): Promise<EntryMetadata> {
    const { id, patch } = validateEntryUpdate(payload);
    return stripSecret(await this.#core.updateEntry(id, patch as EntryPatch));
  }

  async deleteEntry(payload: unknown): Promise<void> {
    const { id } = validateId(payload);
    await this.#core.deleteEntry(id);
  }

  generate(payload: unknown): { password: string } {
    const { options } = validateGenerate(payload);
    return { password: generatePassword(options) };
  }
}
