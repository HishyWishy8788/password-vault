/**
 * Electron main-process bootstrap (DESIGN.md §4).
 *
 * Creates a hardened window (context isolation on, node integration off, sandbox
 * on), wires the IPC handlers to a single VaultService bound to the vault file in
 * userData, and locks down navigation and new-window creation. The renderer is
 * treated as hostile-by-default; this file defines the trust boundary.
 */

import { app, BrowserWindow, clipboard, powerMonitor, shell } from "electron";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { VaultService, type ClipboardPort } from "./ipc/service.js";
import { registerIpc } from "./ipc/register.js";
import { EVENTS } from "./ipc/contract.js";
import type { ExpectedSender } from "./ipc/sender.js";

// In the main process Electron's clipboard calls are synchronous. (With DOM libs
// in scope the global `Clipboard` type merges in async signatures, so adapt it.)
const clipboardPort: ClipboardPort = {
  writeText: (text: string) => {
    clipboard.writeText(text);
  },
  readText: () => clipboard.readText() as unknown as string,
  clear: () => {
    clipboard.clear();
  },
};

const here = dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = join(here, "renderer", "index.html");
const APP_URL = pathToFileURL(INDEX_HTML).href;
const PRELOAD = join(here, "preload.cjs");

let mainWindow: BrowserWindow | null = null;

const vaultPath = join(app.getPath("userData"), "vault.json");
const service = new VaultService(vaultPath, {
  clipboard: clipboardPort,
  autoLockMs: 5 * 60_000,
  clipboardClearMs: 20_000,
  // Tell the renderer to clear any displayed secrets whenever the vault locks
  // (manual or auto). Fired for the live window only.
  onLock: () => mainWindow?.webContents.send(EVENTS.locked),
});

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 980,
    height: 720,
    show: false,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  });

  // Block in-app navigation away from the bundled page and all new windows.
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url !== APP_URL) event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // External links open in the user's browser, never in-app.
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  // Defense in depth: deny every permission request (camera, mic, geo, etc.).
  mainWindow.webContents.session.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

  void mainWindow.loadFile(INDEX_HTML);
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

// Single instance only.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    // Register IPC handlers exactly once (ipcMain.handle throws on a duplicate
    // channel). The expected sender is resolved per call against the LIVE
    // window, so re-creating the window on `activate` needs no re-registration.
    // A null window yields id -1, which no real sender matches → rejected.
    registerIpc(service, (): ExpectedSender => ({
      webContentsId: mainWindow ? mainWindow.webContents.id : -1,
      appUrl: APP_URL,
    }));
    createWindow();

    // Someone else may be at the keyboard when the computer wakes up.
    powerMonitor.on("suspend", () => service.lockForSystem());
    powerMonitor.on("lock-screen", () => service.lockForSystem());

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  app.on("will-quit", () => service.dispose());
}
