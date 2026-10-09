/**
 * Electron IPC wiring (DESIGN.md §4). Thin glue only: it adapts the real
 * IpcMainInvokeEvent into the pure SenderInfo, enforces sender trust, dispatches
 * to VaultService, and sanitizes errors before they cross back to the renderer.
 */

import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { CHANNELS } from "./contract.js";
import type { VaultService } from "./service.js";
import { assertTrustedSender, type ExpectedSender, type SenderInfo } from "./sender.js";
import { AuthError, ValidationError } from "../core/errors.js";

function toSenderInfo(event: IpcMainInvokeEvent): SenderInfo {
  const frame = event.senderFrame;
  return {
    webContentsId: event.sender.id,
    frameUrl: frame?.url ?? null,
    isMainFrame: frame ? frame.parent === null : false,
  };
}

/** Expose ValidationError/AuthError messages; collapse everything else. */
function sanitizeError(err: unknown): Error {
  if (err instanceof ValidationError || err instanceof AuthError) {
    const e = new Error(err.message);
    e.name = err.name;
    return e;
  }
  return new Error("operation failed");
}

/**
 * Register one handler per channel. `getExpected` is a callback (not a value) so
 * sender trust is re-checked against the live window on every invocation.
 */
export function registerIpc(service: VaultService, getExpected: () => ExpectedSender): void {
  const handlers: Record<string, (payload: unknown) => unknown | Promise<unknown>> = {
    [CHANNELS.status]: () => service.status(),
    [CHANNELS.create]: (p) => service.create(p),
    [CHANNELS.unlock]: (p) => service.unlock(p),
    [CHANNELS.lock]: () => service.lock(),
    [CHANNELS.changePassword]: (p) => service.changePassword(p),
    [CHANNELS.entryList]: () => service.listEntries(),
    [CHANNELS.entryReveal]: (p) => service.revealEntry(p),
    [CHANNELS.entryAdd]: (p) => service.addEntry(p),
    [CHANNELS.entryUpdate]: (p) => service.updateEntry(p),
    [CHANNELS.entryDelete]: (p) => service.deleteEntry(p),
    [CHANNELS.entryCopyPassword]: (p) => service.copyPassword(p),
    [CHANNELS.generate]: (p) => service.generate(p),
  };

  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (event, payload) => {
      try {
        assertTrustedSender(toSenderInfo(event), getExpected());
        return await handler(payload);
      } catch (err) {
        throw sanitizeError(err);
      }
    });
  }
}
