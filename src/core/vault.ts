/**
 * VaultCore — the headless, Electron-independent vault engine (DESIGN.md §4–§9).
 *
 * Holds the decrypted vault, the DEK, and the current wrapped DEK in memory only
 * while unlocked. All crypto and file I/O live here; this module has no knowledge
 * of Electron, IPC, or any UI. Lifecycle: create | unlock | <operations> | lock.
 *
 * The master password is required ONLY at create, unlock, and changePassword.
 * Normal entry saves re-encrypt the vault payload with the in-memory DEK and
 * write back the existing wrapped DEK unchanged — the password is never retained.
 */

import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { buildDekWrapAad, buildVaultAad, type KdfParams } from "./aad.js";
import { open, seal, type SealedBox } from "./aead.js";
import { KDF_ALGO, KDF_DEFAULTS, LEN, VERSION } from "./constants.js";
import { atomicWriteFileSync } from "./atomicSave.js";
import { ValidationError } from "./errors.js";
import { parseVaultFile, serializeVaultFile, type VaultFile } from "./format.js";
import { deriveKek, validateKdfParams } from "./kdf.js";

export interface VaultEntry {
  id: string;
  title: string;
  username: string;
  password: string;
  url: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type EntryInput = Omit<VaultEntry, "id" | "createdAt" | "updatedAt">;

interface VaultPlaintext {
  entries: VaultEntry[];
}

/** Metadata-only view sent to a UI for listing (never includes the password). */
export type EntryMetadata = Omit<VaultEntry, "password">;

function nowIso(): string {
  return new Date().toISOString();
}

function stripSecret(e: VaultEntry): EntryMetadata {
  const { password: _password, ...meta } = e;
  void _password;
  return meta;
}

export class VaultCore {
  readonly #path: string;

  // Present only while unlocked.
  #dek: Buffer | null = null;
  #vaultId: Buffer | null = null;
  #kdf: KdfParams | null = null;
  #wrappedDek: SealedBox | null = null; // current wrapped DEK (changes only on password change)
  #plaintext: VaultPlaintext | null = null;

  // Serialize all writes against this instance's file.
  #saveChain: Promise<unknown> = Promise.resolve();

  constructor(path: string) {
    this.#path = path;
  }

  get isUnlocked(): boolean {
    return this.#dek !== null;
  }

  #assertUnlocked(): void {
    if (!this.isUnlocked) throw new ValidationError("vault is locked");
  }

  /** Create a brand-new vault file protected by `masterPassword`. */
  async create(masterPassword: string, kdfParams?: Partial<KdfParams>): Promise<void> {
    if (typeof masterPassword !== "string" || masterPassword.length === 0) {
      throw new ValidationError("master password must be a non-empty string");
    }
    const vaultId = randomBytes(LEN.vaultId);
    const kdf: KdfParams = {
      algo: KDF_ALGO,
      salt: kdfParams?.salt ?? randomBytes(LEN.salt),
      m: kdfParams?.m ?? KDF_DEFAULTS.m,
      t: kdfParams?.t ?? KDF_DEFAULTS.t,
      p: kdfParams?.p ?? KDF_DEFAULTS.p,
    };
    validateKdfParams(kdf);

    const dek = randomBytes(LEN.dek);
    const kek = await deriveKek(masterPassword, kdf);
    const wrappedDek = seal(kek, dek, buildDekWrapAad(VERSION, vaultId, kdf));

    this.#vaultId = vaultId;
    this.#kdf = kdf;
    this.#dek = dek;
    this.#wrappedDek = wrappedDek;
    this.#plaintext = { entries: [] };

    await this.#enqueueSync(() => this.#writeCurrentState());
  }

  /** Unlock an existing vault file. Throws AuthError on wrong password/tamper. */
  async unlock(masterPassword: string): Promise<void> {
    const vf = parseVaultFile(readFileSync(this.#path));
    validateKdfParams(vf.kdf); // bounds enforced before deriving

    const kek = await deriveKek(masterPassword, vf.kdf);
    const dekWrapAad = buildDekWrapAad(vf.version, vf.vaultId, vf.kdf);
    const dek = open(kek, vf.wrappedDek, dekWrapAad); // AuthError if wrong/tampered
    if (dek.length !== LEN.dek) throw new ValidationError("unwrapped DEK has wrong length");

    const plainBuf = open(dek, vf.vault, buildVaultAad(vf.version, vf.vaultId));
    const plaintext = this.#parsePlaintext(plainBuf);

    this.#vaultId = vf.vaultId;
    this.#kdf = vf.kdf;
    this.#dek = dek;
    this.#wrappedDek = vf.wrappedDek; // still valid for the current password
    this.#plaintext = plaintext;
  }

  /**
   * Release secrets. We zero the DEK buffer we own and drop all references so
   * they become eligible for garbage collection.
   *
   * This is NOT secure erasure. JavaScript cannot guarantee memory is wiped:
   * entry passwords and decrypted JSON are immutable strings that can't be
   * overwritten, transient buffers (the KEK, the decrypted payload buffer) and
   * V8's internal copies are reclaimed only when GC runs, on no fixed schedule.
   * Zeroing #dek is a best-effort reduction of exposure window, nothing more.
   */
  lock(): void {
    this.#dek?.fill(0);
    this.#dek = null;
    this.#vaultId = null;
    this.#kdf = null;
    this.#wrappedDek = null;
    this.#plaintext = null;
  }

  /**
   * Change the master password: fresh salt -> new KEK -> re-wrap the SAME DEK.
   * The vault payload ciphertext is left byte-for-byte untouched (wrap-only).
   * Verifies `current` against the on-disk file; the write is serialized and
   * atomic, so a failure leaves the previous file intact.
   */
  async changePassword(current: string, next: string): Promise<void> {
    if (typeof next !== "string" || next.length === 0) {
      throw new ValidationError("new master password must be a non-empty string");
    }
    await this.#enqueueAsync(async () => {
      const vf = parseVaultFile(readFileSync(this.#path));
      validateKdfParams(vf.kdf);
      const curKek = await deriveKek(current, vf.kdf);
      const dek = open(curKek, vf.wrappedDek, buildDekWrapAad(vf.version, vf.vaultId, vf.kdf));
      if (dek.length !== LEN.dek) throw new ValidationError("unwrapped DEK has wrong length");

      const newKdf: KdfParams = { ...vf.kdf, salt: randomBytes(LEN.salt) };
      const newKek = await deriveKek(next, newKdf);
      const newWrappedDek = seal(newKek, dek, buildDekWrapAad(vf.version, vf.vaultId, newKdf));

      atomicWriteFileSync(
        this.#path,
        serializeVaultFile({
          version: vf.version,
          vaultId: vf.vaultId,
          kdf: newKdf,
          wrappedDek: newWrappedDek,
          vault: vf.vault, // reused verbatim — wrap-only
        }),
      );

      // Keep in-memory state consistent if currently unlocked.
      if (this.isUnlocked) {
        this.#kdf = newKdf;
        this.#wrappedDek = newWrappedDek;
      }
    });
  }

  // --- entry operations (require unlock; no master password needed) ---

  listEntries(): EntryMetadata[] {
    this.#assertUnlocked();
    return this.#plaintext!.entries.map(stripSecret);
  }

  /** Reveal a single entry's full contents, including its password. */
  revealEntry(id: string): VaultEntry {
    this.#assertUnlocked();
    const e = this.#plaintext!.entries.find((x) => x.id === id);
    if (!e) throw new ValidationError(`no entry with id ${id}`);
    return { ...e };
  }

  async addEntry(input: EntryInput): Promise<VaultEntry> {
    this.#assertUnlocked();
    const ts = nowIso();
    const entry: VaultEntry = { id: randomUUID(), createdAt: ts, updatedAt: ts, ...input };
    await this.#commit([...this.#plaintext!.entries, entry]);
    return { ...entry };
  }

  async updateEntry(
    id: string,
    patch: Partial<Omit<VaultEntry, "id" | "createdAt">>,
  ): Promise<VaultEntry> {
    this.#assertUnlocked();
    const idx = this.#plaintext!.entries.findIndex((x) => x.id === id);
    if (idx < 0) throw new ValidationError(`no entry with id ${id}`);
    const old = this.#plaintext!.entries[idx]!;
    const updated: VaultEntry = {
      ...old,
      ...patch,
      id: old.id,
      createdAt: old.createdAt,
      updatedAt: nowIso(),
    };
    const next = [...this.#plaintext!.entries];
    next[idx] = updated;
    await this.#commit(next);
    return { ...updated };
  }

  async deleteEntry(id: string): Promise<void> {
    this.#assertUnlocked();
    const next = this.#plaintext!.entries.filter((x) => x.id !== id);
    if (next.length === this.#plaintext!.entries.length) {
      throw new ValidationError(`no entry with id ${id}`);
    }
    await this.#commit(next);
  }

  // --- internals ---

  /**
   * Apply `nextEntries` and persist, committing only if the save succeeds. On
   * any failure the previous in-memory array reference is restored so on-disk
   * and in-memory state stay in sync. Operations must be awaited sequentially;
   * concurrent mutations on one instance are not supported.
   */
  async #commit(nextEntries: VaultEntry[]): Promise<void> {
    const plaintext = this.#plaintext!;
    const snapshot = plaintext.entries;
    plaintext.entries = nextEntries;
    try {
      await this.#enqueueSync(() => this.#writeCurrentState());
    } catch (err) {
      // Roll back in-memory state — but only if the vault is still the same
      // unlocked session. If lock() ran while this write was in flight, the
      // write failed with "vault state incomplete"; we surface that error and
      // do not touch the now-cleared state (guards the lock/in-flight race).
      if (this.#plaintext === plaintext) plaintext.entries = snapshot;
      throw err;
    }
  }

  /** Encrypt the current in-memory state and write it atomically. No password. */
  #writeCurrentState(): void {
    if (!this.#dek || !this.#vaultId || !this.#kdf || !this.#wrappedDek || !this.#plaintext) {
      throw new ValidationError("vault state incomplete");
    }
    const vault = seal(
      this.#dek,
      Buffer.from(JSON.stringify(this.#plaintext), "utf8"),
      buildVaultAad(VERSION, this.#vaultId),
    );
    const vf: VaultFile = {
      version: VERSION,
      vaultId: this.#vaultId,
      kdf: this.#kdf,
      wrappedDek: this.#wrappedDek, // unchanged on a normal save
      vault,
    };
    atomicWriteFileSync(this.#path, serializeVaultFile(vf));
  }

  #parsePlaintext(buf: Buffer): VaultPlaintext {
    let json: unknown;
    try {
      json = JSON.parse(buf.toString("utf8"));
    } catch {
      throw new ValidationError("decrypted vault is not valid JSON");
    }
    if (
      typeof json !== "object" ||
      json === null ||
      !Array.isArray((json as { entries?: unknown }).entries)
    ) {
      throw new ValidationError("decrypted vault has no entries array");
    }
    return json as VaultPlaintext;
  }

  // Serialize writes so two operations can never interleave on the same file.
  #enqueueSync(fn: () => void): Promise<void> {
    return this.#enqueueAsync(async () => fn());
  }

  #enqueueAsync(fn: () => Promise<void>): Promise<void> {
    const result = this.#saveChain.then(fn, fn);
    this.#saveChain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
