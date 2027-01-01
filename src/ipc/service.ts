/**
 * VaultService — the validated, UI-facing façade over VaultCore (DESIGN.md §4).
 *
 * Runs in the main process. Validates every argument, enforces locked-state
 * rules, returns only the fields the current action needs, and owns two
 * security behaviours via injected ports (so it stays Electron-free and
 * testable): inactivity auto-lock and main-process clipboard copy with auto-clear.
 *
 * `onLock` fires whenever the vault transitions to locked (manual OR auto); the
 * main process wires it to a webContents message so the renderer clears secrets.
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
  validateNewMasterPassword,
} from "./validate.js";
import { AutoLocker, type TimerPort } from "./autolock.js";
import { ValidationError } from "../core/errors.js";

/** Minimal clipboard surface (Electron's `clipboard` satisfies this). */
export interface ClipboardPort {
  writeText(text: string): void;
  readText(): string;
  clear(): void;
}

export interface VaultServiceOptions {
  core?: VaultCore;
  clipboard?: ClipboardPort;
  /** Called whenever the vault becomes locked (manual or auto). */
  onLock?: () => void;
  /** Inactivity timeout in ms; <= 0 disables auto-lock. Default 5 minutes. */
  autoLockMs?: number;
  /** Clipboard auto-clear delay in ms. Default 20 seconds. */
  clipboardClearMs?: number;
  /** Injectable timers (auto-lock + clipboard clear) for tests. */
  timers?: TimerPort;
}

function stripSecret(e: VaultEntry): EntryMetadata {
  const { password: _password, ...meta } = e;
  void _password;
  return meta;
}

const realTimers: TimerPort = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h),
};

export class VaultService {
  readonly #core: VaultCore;
  readonly #path: string;
  readonly #clipboard: ClipboardPort | null;
  readonly #onLock: (() => void) | undefined;
  readonly #autoLock: AutoLocker | null;
  readonly #timers: TimerPort;
  readonly #clipboardClearMs: number;

  #clipboardTimer: ReturnType<typeof setTimeout> | null = null;
  #lastCopied: string | null = null;
  #lockCount = 0;

  constructor(path: string, opts: VaultServiceOptions = {}) {
    this.#path = path;
    this.#core = opts.core ?? new VaultCore(path);
    this.#clipboard = opts.clipboard ?? null;
    this.#onLock = opts.onLock;
    this.#timers = opts.timers ?? realTimers;
    this.#clipboardClearMs = opts.clipboardClearMs ?? 20_000;
    const autoLockMs = opts.autoLockMs ?? 5 * 60_000;
    this.#autoLock =
      autoLockMs > 0 ? new AutoLocker(autoLockMs, () => this.#onLocked("auto"), this.#timers) : null;
  }

  status(): VaultStatus {
    return { exists: existsSync(this.#path), unlocked: this.#core.isUnlocked };
  }

  async create(payload: unknown): Promise<void> {
    if (existsSync(this.#path)) throw new ValidationError("a vault already exists");
    const { masterPassword } = validateNewMasterPassword(payload);
    await this.#openSession(() => this.#core.create(masterPassword));
  }

  async unlock(payload: unknown): Promise<void> {
    if (!existsSync(this.#path)) throw new ValidationError("no vault to unlock");
    if (this.#core.isUnlocked) throw new ValidationError("vault is already unlocked");
    const { masterPassword } = validateMasterPassword(payload);
    await this.#openSession(() => this.#core.unlock(masterPassword));
  }

  /** Manual lock. */
  lock(): void {
    this.#lockCount += 1;
    this.#onLocked("manual");
  }

  /** Lock because the computer is going to sleep or its screen was locked. */
  lockForSystem(): void {
    // Count it even when locked: an unlock may be waiting on key derivation.
    this.#lockCount += 1;
    if (this.#core.isUnlocked) this.#onLocked("system");
  }

  async changePassword(payload: unknown): Promise<void> {
    const { current, next } = validateChangePassword(payload);
    await this.#core.changePassword(current, next);
    this.#touch();
  }

  listEntries(): EntryMetadata[] {
    const list = this.#core.listEntries(); // throws if locked
    this.#touch();
    return list;
  }

  revealEntry(payload: unknown): VaultEntry {
    const { id } = validateId(payload);
    const entry = this.#core.revealEntry(id); // throws if locked
    this.#touch();
    return entry;
  }

  async addEntry(payload: unknown): Promise<EntryMetadata> {
    const { input } = validateEntryAdd(payload);
    const meta = stripSecret(await this.#core.addEntry(input));
    this.#touch();
    return meta;
  }

  async updateEntry(payload: unknown): Promise<EntryMetadata> {
    const { id, patch } = validateEntryUpdate(payload);
    const meta = stripSecret(await this.#core.updateEntry(id, patch as EntryPatch));
    this.#touch();
    return meta;
  }

  async deleteEntry(payload: unknown): Promise<void> {
    const { id } = validateId(payload);
    await this.#core.deleteEntry(id);
    this.#touch();
  }

  /** Copy an entry's password to the clipboard IN THE MAIN PROCESS, auto-clearing. */
  copyPassword(payload: unknown): void {
    if (!this.#clipboard) throw new ValidationError("clipboard unavailable");
    const { id } = validateId(payload);
    const entry = this.#core.revealEntry(id); // throws if locked; password not returned to renderer
    this.#clipboard.writeText(entry.password);
    this.#lastCopied = entry.password;
    this.#scheduleClipboardClear(entry.password);
    this.#touch();
  }

  generate(payload: unknown): { password: string } {
    const { options } = validateGenerate(payload);
    const result = { password: generatePassword(options) };
    this.#touch();
    return result;
  }

  /** For main-process shutdown/teardown. */
  dispose(): void {
    this.#autoLock?.disarm();
    this.#cancelClipboardClear();
  }

  // --- internals ---

  /** Run create/unlock, but stay locked if a lock was requested meanwhile. */
  async #openSession(open: () => Promise<void>): Promise<void> {
    const lockCount = this.#lockCount;
    await open();
    if (lockCount !== this.#lockCount) {
      this.#core.lock();
      throw new ValidationError("The vault was locked while opening. Unlock it again.");
    }
    this.#autoLock?.arm();
  }

  #touch(): void {
    this.#autoLock?.touch();
  }

  #onLocked(_reason: "manual" | "auto" | "system"): void {
    this.#core.lock();
    this.#autoLock?.disarm();
    this.#clearClipboardSecret();
    this.#onLock?.();
  }

  #scheduleClipboardClear(text: string): void {
    this.#cancelClipboardClear();
    this.#clipboardTimer = this.#timers.set(() => {
      this.#clipboardTimer = null;
      // Only clear if the clipboard still holds exactly what we put there.
      if (this.#clipboard && this.#clipboard.readText() === text) this.#clipboard.clear();
      if (this.#lastCopied === text) this.#lastCopied = null;
    }, this.#clipboardClearMs);
  }

  #cancelClipboardClear(): void {
    if (this.#clipboardTimer !== null) {
      this.#timers.clear(this.#clipboardTimer);
      this.#clipboardTimer = null;
    }
  }

  /** On lock, wipe a copied password from the clipboard if it is still there. */
  #clearClipboardSecret(): void {
    this.#cancelClipboardClear();
    if (this.#clipboard && this.#lastCopied !== null && this.#clipboard.readText() === this.#lastCopied) {
      this.#clipboard.clear();
    }
    this.#lastCopied = null;
  }
}
