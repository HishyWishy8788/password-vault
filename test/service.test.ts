import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultService } from "../src/ipc/service.js";
import { ValidationError } from "../src/core/errors.js";

const PW = "a strong master password";
let dir: string;
let path: string;
let svc: VaultService;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "svc-test-"));
  path = join(dir, "vault.json");
  svc = new VaultService(path, { autoLockMs: 0 }); // disable auto-lock timers in these tests
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("VaultService boundary behavior", () => {
  it("reports status and enforces create/unlock preconditions", async () => {
    expect(svc.status()).toEqual({ exists: false, unlocked: false });
    await expect(svc.unlock({ masterPassword: PW })).rejects.toBeInstanceOf(ValidationError);

    await svc.create({ masterPassword: PW });
    expect(svc.status()).toEqual({ exists: true, unlocked: true });
    // Creating again over an existing vault is refused.
    await expect(svc.create({ masterPassword: PW })).rejects.toBeInstanceOf(ValidationError);
  });

  it("blocks entry operations while locked", () => {
    expect(() => svc.listEntries()).toThrow(ValidationError);
    expect(() => svc.revealEntry({ id: "x" })).toThrow(ValidationError);
  });

  it("listing returns metadata only; reveal returns the password", async () => {
    await svc.create({ masterPassword: PW });
    const meta = await svc.addEntry({
      input: { title: "Email", username: "u", password: "s3cret", url: "", notes: "" },
    });
    // add returns metadata, not the secret.
    expect(meta).not.toHaveProperty("password");

    const list = svc.listEntries();
    expect(list).toHaveLength(1);
    expect(list[0]).not.toHaveProperty("password");

    const full = svc.revealEntry({ id: meta.id });
    expect(full.password).toBe("s3cret");
  });

  it("rejects malformed payloads at the boundary", async () => {
    await svc.create({ masterPassword: PW });
    await expect(svc.addEntry({ input: { title: "t" } })).rejects.toBeInstanceOf(ValidationError);
    await expect(svc.updateEntry({ id: "a", patch: { bogus: "x" } })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("generates a password of the requested length", async () => {
    const { password } = svc.generate({ options: { length: 24 } });
    expect(password).toHaveLength(24);
  });

  it("supports a full change-password cycle through the service", async () => {
    await svc.create({ masterPassword: PW });
    await svc.addEntry({ input: { title: "A", username: "u", password: "p", url: "", notes: "" } });
    await svc.changePassword({ current: PW, next: "the new master password" });
    svc.lock();

    const svc2 = new VaultService(path, { autoLockMs: 0 });
    await expect(svc2.unlock({ masterPassword: PW })).rejects.toBeTruthy(); // old pw fails
    await svc2.unlock({ masterPassword: "the new master password" });
    expect(svc2.listEntries()).toHaveLength(1);
  });
});
