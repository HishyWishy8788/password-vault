import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VaultCore } from "../src/core/vault.js";
import { AuthError, ValidationError } from "../src/core/errors.js";

// Fast KDF params (still within accepted bounds: m>=19456, t>=1, p>=1).
const FAST = { m: 19456, t: 1, p: 1 };
const PW = "correct horse battery staple";

let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vault-test-"));
  path = join(dir, "vault.json");
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function freshVault(): Promise<VaultCore> {
  const v = new VaultCore(path);
  await v.create(PW, FAST);
  return v;
}

describe("vault lifecycle", () => {
  it("creates, unlocks, and round-trips entries", async () => {
    const v = await freshVault();
    const added = await v.addEntry(
      { title: "Email", username: "me@example.com", password: "s3cret!", url: "https://mail", notes: "" },
    );
    v.lock();
    expect(v.isUnlocked).toBe(false);

    const v2 = new VaultCore(path);
    await v2.unlock(PW);
    const list = v2.listEntries();
    expect(list).toHaveLength(1);
    // listEntries must NOT leak the password.
    expect(list[0]).not.toHaveProperty("password");
    expect(list[0]!.title).toBe("Email");
    // reveal returns the secret explicitly.
    expect(v2.revealEntry(added.id).password).toBe("s3cret!");
  });

  it("operations fail while locked", async () => {
    const v = await freshVault();
    v.lock();
    expect(() => v.listEntries()).toThrow(ValidationError);
  });
});

describe("authentication failures (valid shape, bad secret/tamper)", () => {
  it("wrong password throws AuthError", async () => {
    await freshVault();
    const v = new VaultCore(path);
    await expect(v.unlock("wrong password")).rejects.toBeInstanceOf(AuthError);
  });

  it("tampering with salt (correct length) throws AuthError", async () => {
    await freshVault();
    const file = JSON.parse(readFileSync(path, "utf8"));
    // Flip the salt to a different valid-length value.
    file.kdf.salt = Buffer.alloc(16, 0xff).toString("base64");
    writeFileSync(path, JSON.stringify(file));
    const v = new VaultCore(path);
    await expect(v.unlock(PW)).rejects.toBeInstanceOf(AuthError);
  });

  it("flipping a byte in the vault ciphertext throws AuthError", async () => {
    await freshVault();
    const file = JSON.parse(readFileSync(path, "utf8"));
    const ct = Buffer.from(file.vault.ct, "base64");
    ct[0]! ^= 0x01;
    file.vault.ct = ct.toString("base64");
    writeFileSync(path, JSON.stringify(file));
    const v = new VaultCore(path);
    await expect(v.unlock(PW)).rejects.toBeInstanceOf(AuthError);
  });
});

describe("validation failures (fail before derivation)", () => {
  it("unsupported version throws ValidationError", async () => {
    await freshVault();
    const file = JSON.parse(readFileSync(path, "utf8"));
    file.version = 2;
    writeFileSync(path, JSON.stringify(file));
    const v = new VaultCore(path);
    await expect(v.unlock(PW)).rejects.toBeInstanceOf(ValidationError);
  });

  it("out-of-bounds KDF memory throws ValidationError", async () => {
    await freshVault();
    const file = JSON.parse(readFileSync(path, "utf8"));
    file.kdf.m = 999999999; // far above 256 MiB ceiling
    writeFileSync(path, JSON.stringify(file));
    const v = new VaultCore(path);
    await expect(v.unlock(PW)).rejects.toBeInstanceOf(ValidationError);
  });

  it("malformed base64 salt throws ValidationError", async () => {
    await freshVault();
    const file = JSON.parse(readFileSync(path, "utf8"));
    file.kdf.salt = "not valid base64!!!";
    writeFileSync(path, JSON.stringify(file));
    const v = new VaultCore(path);
    await expect(v.unlock(PW)).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("password change (envelope re-wrap)", () => {
  it("new password works, old password fails, entries preserved", async () => {
    const v = await freshVault();
    await v.addEntry({ title: "Bank", username: "u", password: "p", url: "", notes: "" });
    const ctBefore = JSON.parse(readFileSync(path, "utf8")).vault.ct;

    await v.changePassword(PW, "a brand new master password");

    // Old password must fail on the updated file.
    const old = new VaultCore(path);
    await expect(old.unlock(PW)).rejects.toBeInstanceOf(AuthError);

    // New password unlocks and entries survive.
    const fresh = new VaultCore(path);
    await fresh.unlock("a brand new master password");
    expect(fresh.listEntries()).toHaveLength(1);
    expect(fresh.listEntries()[0]!.title).toBe("Bank");

    // Re-wrap only: the vault payload ciphertext is unchanged.
    const ctAfter = JSON.parse(readFileSync(path, "utf8")).vault.ct;
    expect(ctAfter).toBe(ctBefore);
  });

  it("wrong current password cannot change the password", async () => {
    const v = await freshVault();
    await expect(v.changePassword("wrong", "whatever")).rejects.toBeInstanceOf(AuthError);
  });
});

describe("durability", () => {
  it("a failed save leaves the existing vault intact", async () => {
    const v = await freshVault();
    await v.addEntry({ title: "Keep", username: "u", password: "p", url: "", notes: "" });
    const good = readFileSync(path);

    // Force a save failure: point a second instance at a path whose parent dir
    // does not exist, so the atomic write throws and must not corrupt anything.
    const badPath = join(dir, "nonexistent-subdir", "vault.json");
    const v2 = new VaultCore(badPath);
    await expect(v2.create(PW, FAST)).rejects.toBeTruthy();
    expect(existsSync(badPath)).toBe(false);

    // Original vault still opens and is byte-identical.
    expect(readFileSync(path).equals(good)).toBe(true);
    const reopened = new VaultCore(path);
    await reopened.unlock(PW);
    expect(reopened.listEntries()[0]!.title).toBe("Keep");
  });

  it("a failed save rolls back in-memory state (stays in sync with disk)", async () => {
    const v = await freshVault();
    await v.addEntry({ title: "First", username: "u", password: "p", url: "", notes: "" });

    // Remove the directory so the next atomic write fails at temp-file creation.
    rmSync(dir, { recursive: true, force: true });
    await expect(
      v.addEntry({ title: "Doomed", username: "u", password: "p", url: "", notes: "" }),
    ).rejects.toBeTruthy();

    // The failed add must NOT survive in memory: still exactly the first entry.
    const list = v.listEntries();
    expect(list).toHaveLength(1);
    expect(list[0]!.title).toBe("First");
  });

  it("locking while a write is in flight fails cleanly, no crash", async () => {
    const v = await freshVault();
    // Start a write but do not await it, then lock before it runs.
    const pending = v.addEntry({ title: "Race", username: "u", password: "p", url: "", notes: "" });
    v.lock();
    // The in-flight write must reject with a clean ValidationError, not a TypeError.
    await expect(pending).rejects.toBeInstanceOf(ValidationError);
    expect(v.isUnlocked).toBe(false);
    expect(() => v.listEntries()).toThrow(ValidationError);
  });

  it("no temp files are left behind after a normal save", async () => {
    await freshVault();
    const { readdirSync } = await import("node:fs");
    const leftovers = readdirSync(dir).filter((f) => f.endsWith(".tmp"));
    expect(leftovers).toHaveLength(0);
  });
});
