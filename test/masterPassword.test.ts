import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ValidationError } from "../src/core/errors.js";
import { masterPasswordProblem } from "../src/core/masterPassword.js";
import { VaultCore } from "../src/core/vault.js";
import { VaultService } from "../src/ipc/service.js";

const PW = "a strong master password";
let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "svc-master-"));
  path = join(dir, "vault.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("master password rule", () => {
  it.each(["", "short", "elevenchars", "aaaaaaaaaaaaaaaa", "abababababab"])("rejects %j", (pw) => {
    expect(masterPasswordProblem(pw)).not.toBeNull();
  });

  it.each(["twelve chars", "correct horse battery", "pässwörter-sind-gut"])("accepts %j", (pw) => {
    expect(masterPasswordProblem(pw)).toBeNull();
  });

  it("is enforced by the main process for a new vault and a changed password", async () => {
    const svc = new VaultService(path, { autoLockMs: 0 });
    await expect(svc.create({ masterPassword: "short" })).rejects.toBeInstanceOf(ValidationError);
    expect(svc.status().exists).toBe(false);

    await svc.create({ masterPassword: PW });
    await expect(svc.changePassword({ current: PW, next: "short" })).rejects.toBeInstanceOf(ValidationError);
  });

  it("still unlocks a vault created before the rule existed", async () => {
    await new VaultCore(path).create("old");
    const svc = new VaultService(path, { autoLockMs: 0 });
    await svc.unlock({ masterPassword: "old" });
    expect(svc.status().unlocked).toBe(true);
  });
});

describe("locking with the system", () => {
  it("locks an open vault and tells the renderer", async () => {
    const onLock = vi.fn();
    const svc = new VaultService(path, { autoLockMs: 0, onLock });
    await svc.create({ masterPassword: PW });
    svc.lockForSystem();
    expect(svc.status().unlocked).toBe(false);
    expect(onLock).toHaveBeenCalledOnce();
  });

  it("does nothing visible when the vault is already locked", () => {
    const onLock = vi.fn();
    new VaultService(path, { autoLockMs: 0, onLock }).lockForSystem();
    expect(onLock).not.toHaveBeenCalled();
  });

  it("stays locked when the computer sleeps while an unlock is in progress", async () => {
    const svc = new VaultService(path, { autoLockMs: 0 });
    await svc.create({ masterPassword: PW });
    svc.lock();
    const unlocking = svc.unlock({ masterPassword: PW });
    svc.lockForSystem();
    await expect(unlocking).rejects.toBeInstanceOf(ValidationError);
    expect(svc.status().unlocked).toBe(false);
  });
});
