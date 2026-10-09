/**
 * Preload bridge (DESIGN.md §4).
 *
 * Runs with contextIsolation + sandbox. Exposes a single, frozen `window.vault`
 * object whose methods are thin wrappers over ipcRenderer.invoke on the fixed
 * channel set — the renderer can reach the main process ONLY through these.
 * No Node APIs, no ipcRenderer, and no channel strings are exposed to page code.
 *
 * Build note: sandboxed preloads must be CommonJS; this file is bundled to
 * `preload.cjs` (see docs/BUILD.md). The import of CHANNELS is inlined by the
 * bundler — contract.ts has only type-level Node dependencies.
 */

import { contextBridge, ipcRenderer } from "electron";
import { CHANNELS, EVENTS } from "./ipc/contract.js";
import type { Protocol } from "./ipc/contract.js";
import type { EntryInput, EntryMetadata, VaultEntry } from "./core/vault.js";
import type { GenerateOptions } from "./core/generator.js";
import type { EntryPatch, VaultStatus } from "./ipc/contract.js";

export interface VaultBridge {
  status(): Promise<VaultStatus>;
  create(masterPassword: string): Promise<void>;
  unlock(masterPassword: string): Promise<void>;
  lock(): Promise<void>;
  changePassword(current: string, next: string): Promise<void>;
  listEntries(): Promise<EntryMetadata[]>;
  revealEntry(id: string): Promise<VaultEntry>;
  addEntry(input: EntryInput): Promise<EntryMetadata>;
  updateEntry(id: string, patch: EntryPatch): Promise<EntryMetadata>;
  deleteEntry(id: string): Promise<void>;
  copyPassword(id: string): Promise<void>;
  generatePassword(options?: GenerateOptions): Promise<{ password: string }>;
  /** Subscribe to lock events (manual or auto). Returns an unsubscribe fn. */
  onLocked(callback: () => void): () => void;
}

function invoke<C extends keyof Protocol>(channel: C, payload?: Protocol[C][0]): Promise<Protocol[C][1]> {
  return ipcRenderer.invoke(channel, payload) as Promise<Protocol[C][1]>;
}

const bridge: VaultBridge = {
  status: () => invoke(CHANNELS.status),
  create: (masterPassword) => invoke(CHANNELS.create, { masterPassword }),
  unlock: (masterPassword) => invoke(CHANNELS.unlock, { masterPassword }),
  lock: () => invoke(CHANNELS.lock),
  changePassword: (current, next) => invoke(CHANNELS.changePassword, { current, next }),
  listEntries: () => invoke(CHANNELS.entryList),
  revealEntry: (id) => invoke(CHANNELS.entryReveal, { id }),
  addEntry: (input) => invoke(CHANNELS.entryAdd, { input }),
  updateEntry: (id, patch) => invoke(CHANNELS.entryUpdate, { id, patch }),
  deleteEntry: (id) => invoke(CHANNELS.entryDelete, { id }),
  copyPassword: (id) => invoke(CHANNELS.entryCopyPassword, { id }),
  generatePassword: (options) =>
    invoke(CHANNELS.generate, options === undefined ? {} : { options }),
  onLocked: (callback) => {
    const listener = (): void => callback();
    ipcRenderer.on(EVENTS.locked, listener);
    return () => ipcRenderer.removeListener(EVENTS.locked, listener);
  },
};

contextBridge.exposeInMainWorld("vault", Object.freeze(bridge));
