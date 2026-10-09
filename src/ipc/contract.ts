/**
 * The IPC contract: the complete, closed set of operations the renderer may
 * invoke, with their request/response shapes (DESIGN.md §4).
 *
 * This is the whole trust-boundary surface. Anything not listed here is not
 * reachable from the renderer. Channels are namespaced and explicit.
 */

import type { EntryInput, EntryMetadata, VaultEntry } from "../core/vault.js";
import type { GenerateOptions } from "../core/generator.js";

export const CHANNELS = {
  status: "vault:status",
  create: "vault:create",
  unlock: "vault:unlock",
  lock: "vault:lock",
  changePassword: "vault:changePassword",
  entryList: "entry:list",
  entryReveal: "entry:reveal",
  entryAdd: "entry:add",
  entryUpdate: "entry:update",
  entryDelete: "entry:delete",
  entryCopyPassword: "entry:copyPassword",
  generate: "password:generate",
} as const;

export type ChannelName = (typeof CHANNELS)[keyof typeof CHANNELS];

/** The set of valid channel strings, for O(1) membership checks. */
export const CHANNEL_SET: ReadonlySet<string> = new Set(Object.values(CHANNELS));

/** One-way main -> renderer events (webContents.send). */
export const EVENTS = {
  locked: "vault:locked",
} as const;

export interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
}

export type EntryPatch = Partial<Omit<VaultEntry, "id" | "createdAt">>;

/** Maps each channel to its [request, response] types (documentation + typing). */
export interface Protocol {
  [CHANNELS.status]: [void, VaultStatus];
  [CHANNELS.create]: [{ masterPassword: string }, void];
  [CHANNELS.unlock]: [{ masterPassword: string }, void];
  [CHANNELS.lock]: [void, void];
  [CHANNELS.changePassword]: [{ current: string; next: string }, void];
  [CHANNELS.entryList]: [void, EntryMetadata[]];
  [CHANNELS.entryReveal]: [{ id: string }, VaultEntry];
  [CHANNELS.entryAdd]: [{ input: EntryInput }, EntryMetadata];
  [CHANNELS.entryUpdate]: [{ id: string; patch: EntryPatch }, EntryMetadata];
  [CHANNELS.entryDelete]: [{ id: string }, void];
  [CHANNELS.entryCopyPassword]: [{ id: string }, void];
  [CHANNELS.generate]: [{ options?: GenerateOptions }, { password: string }];
}
