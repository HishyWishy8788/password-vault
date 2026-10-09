import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultService, type ClipboardPort } from "../src/ipc/service.js";
import type { TimerPort } from "../src/ipc/autolock.js";

const PW = "a strong master password";

function fakeClipboard(): ClipboardPort & { text: string } {
  return {
    text: "",
    writeText(t: string) {
      this.text = t;
    },
    readText() {
      return this.text;
    },
    clear() {
      this.text = "";
    },
  };
}

function multiTimers() {
  const timers = new Map<number, () => void>();
  let id = 1;
  const port: TimerPort = {
    set: (fn) => {
      const i = id++;
      timers.set(i, fn);
      return i as unknown as ReturnType<typeof setTimeout>;
    },
    clear: (h) => {
      timers.delete(h as unknown as number);
    },
  };
  return {
    port,
    fireAll: () => {
      for (const [i, fn] of [...timers]) {
        timers.delete(i);
        fn();
      }
    },
    size: () => timers.size,
  };
}

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "svc-sec-"));
  path = join(dir, "vault.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function withEntry(svc: VaultService, password: string) {
  await svc.create({ masterPassword: PW });
  return svc.addEntry({ input: { title: "T", username: "u", password, url: "", notes: "" } });
}

describe("clipboard copy (main process)", () => {
  it("copies the password and auto-clears it", async () => {
    const clip = fakeClipboard();
    const t = multiTimers();
    const svc = new VaultService(path, { clipboard: clip, timers: t.port, autoLockMs: 0, clipboardClearMs: 5000 });
    const meta = await withEntry(svc, "topsecret");

    svc.copyPassword({ id: meta.id });
    expect(clip.text).toBe("topsecret"); // password reached clipboard, not the renderer

    t.fireAll(); // elapse the clipboard-clear timer
    expect(clip.text).toBe(""); // auto-cleared
  });

  it("does not clear the clipboard if the user replaced it meanwhile", async () => {
    const clip = fakeClipboard();
    const t = multiTimers();
    const svc = new VaultService(path, { clipboard: clip, timers: t.port, autoLockMs: 0, clipboardClearMs: 5000 });
    const meta = await withEntry(svc, "topsecret");
    svc.copyPassword({ id: meta.id });
    clip.text = "something the user copied"; // changed by someone else
    t.fireAll();
    expect(clip.text).toBe("something the user copied"); // left intact
  });
});

describe("locking", () => {
  it("manual lock fires onLock, locks the core, and wipes the copied secret", async () => {
    const clip = fakeClipboard();
    const onLock = vi.fn();
    const t = multiTimers();
    const svc = new VaultService(path, { clipboard: clip, onLock, timers: t.port, autoLockMs: 0, clipboardClearMs: 9999 });
    const meta = await withEntry(svc, "topsecret");
    svc.copyPassword({ id: meta.id });
    expect(clip.text).toBe("topsecret");

    svc.lock();
    expect(onLock).toHaveBeenCalledTimes(1);
    expect(svc.status().unlocked).toBe(false);
    expect(clip.text).toBe(""); // secret wiped from clipboard on lock
  });

  it("auto-lock fires onLock and locks after inactivity", async () => {
    const onLock = vi.fn();
    const t = multiTimers();
    const svc = new VaultService(path, { onLock, timers: t.port, autoLockMs: 1000 });
    await svc.create({ masterPassword: PW });
    expect(svc.status().unlocked).toBe(true);

    t.fireAll(); // elapse the inactivity timer
    expect(onLock).toHaveBeenCalledTimes(1);
    expect(svc.status().unlocked).toBe(false);
  });
});
