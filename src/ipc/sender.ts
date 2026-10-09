/**
 * Sender / frame validation (DESIGN.md §4).
 *
 * Every IPC invocation must prove it came from our own top-level window frame,
 * not from an <iframe>, a popup, a devtools context, or some other webContents.
 * Electron's docs are explicit that `ipcMain.handle` callbacks should validate
 * the sender. This is the pure predicate; the Electron adapter in register.ts
 * feeds it fields extracted from the real IpcMainInvokeEvent so it stays unit
 * testable.
 */

import { ValidationError } from "../core/errors.js";

/** The minimal facts we need about an incoming IPC event's sender. */
export interface SenderInfo {
  /** webContents.id of the sender. */
  webContentsId: number;
  /** URL of the sending frame (senderFrame.url), or null if unavailable. */
  frameUrl: string | null;
  /** True iff the sender frame is the top-level main frame (no parent). */
  isMainFrame: boolean;
}

/** What a trusted sender must match: our window's webContents and app origin. */
export interface ExpectedSender {
  webContentsId: number;
  /** Exact app origin/URL the main frame is expected to be loaded from. */
  appUrl: string;
}

/**
 * Throw ValidationError unless `info` is our main window's top frame loaded from
 * the expected app URL. Matching the full `appUrl` prefix (origin + path)
 * rejects navigations away from the bundled page.
 */
export function assertTrustedSender(info: SenderInfo, expected: ExpectedSender): void {
  if (info.webContentsId !== expected.webContentsId) {
    throw new ValidationError("ipc sender: unexpected webContents");
  }
  if (!info.isMainFrame) {
    throw new ValidationError("ipc sender: not the main frame");
  }
  if (info.frameUrl === null || !info.frameUrl.startsWith(expected.appUrl)) {
    throw new ValidationError("ipc sender: unexpected frame url");
  }
}
