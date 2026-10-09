/**
 * VaultCore — the headless, Electron-independent vault engine (DESIGN.md §4–§9).
 *
 * Holds the decrypted vault and the DEK in memory only while unlocked. All
 * crypto and file I/O live here; this module has no knowledge of Electron, IPC,
 * or any UI. Lifecycle: create | unlock | <operations> | lock.
 */

import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { buildDekWrapAad, buildVaultAad, type KdfParams } from "./aad.js";
import { open, seal } from "./aead.js";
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
  #plaintext: VaultPlaintext | null = null;

  // Serialize saves against this instance's file.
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
    const plaintext: VaultPlaintext = { entries: [] };

    this.#vaultId = vaultId;
    this.#kdf = kdf;
    this.#dek = dek;
    this.#plaintext = plaintext;

    await this.#persist(masterPassword);
  }

  /** Unlock an existing vault file. Throws AuthError on wrong password/tamper. */
  async unlock(masterPassword: string): Promise<void> {
    const raw = readFileSync(this.#path);
    const vf = parseVaultFile(raw);
    validateKdfParams(vf.kdf); // bounds enforced before deriving

    const kek = await deriveKek(masterPassword, vf.kdf);
    const dekWrapAad = buildDekWrapAad(vf.version, vf.vaultId, vf.kdf);
    const dek = open(kek, vf.wrappedDek, dekWrapAad); // AuthError if wrong/tampered
    if (dek.length !== LEN.dek) throw new ValidationError("unwrapped DEK has wrong length");

    const vaultAad = buildVaultAad(vf.version, vf.vaultId);
    const plainBuf = open(dek, vf.vault, vaultAad);
    const plaintext = this.#parsePlaintext(plainBuf);

    this.#vaultId = vf.vaultId;
    this.#kdf = vf.kdf;
    this.#dek = dek;
    this.#plaintext = plaintext;
  }

  /** Drop all secrets from memory. */
  lock(): void {
    this.#dek?.fill(0);
    this.#dek = null;
    this.#vaultId = null;
    this.#kdf = null;
    this.#plaintext = null;
  }

  /**
   * Change the master password: fresh salt -> new KEK -> re-wrap the SAME DEK.
   * The vault payload ciphertext is left byte-for-byte untouched — this is a
   * pure wrap-only operation (envelope encryption). The write is serialized and
   * atomic, so a failure leaves the previous file intact.
   */
  async changePassword(current: string, next: string): Promise<void> {
    if (typeof next !== "string" || next.length === 0) {
      throw new ValidationError("new master password must be a non-empty string");
    }
    const run = async (): Promise<void> => {
      // Re-derive and verify the current password against the on-disk file.
      const vf = parseVaultFile(readFileSync(this.#path));
      validateKdfParams(vf.kdf);
      const curKek = await deriveKek(current, vf.kdf);
      const curAad = buildDekWrapAad(vf.version, vf.vaultId, vf.kdf);
      const dek = open(curKek, vf.wrappedDek, curAad); // AuthError if `current` wrong
      if (dek.length !== LEN.dek) throw new ValidationError("unwrapped DEK has wrong length");

      // Fresh salt -> new KEK -> re-wrap the same DEK. Vault payload unchanged.
      const newKdf: KdfParams = { ...vf.kdf, salt: randomBytes(LEN.salt) };
      const newKek = await deriveKek(next, newKdf);
      const newWrappedDek = seal(newKek, dek, buildDekWrapAad(vf.version, vf.vaultId, newKdf));

      const updated: VaultFile = {
        version: vf.version,
        vaultId: vf.vaultId,
        kdf: newKdf,
        wrappedDek: newWrappedDek,
        vault: vf.vault, // reused verbatim
      };
      atomicWriteFileSync(this.#path, serializeVaultFile(updated));

      // Keep in-memory KDF consistent if the vault is currently unlocked, so a
      // later entry save under the new password uses the new salt.
      if (this.isUnlocked) this.#kdf = newKdf;
    };
    const result = this.#saveChain.then(run, run);
    this.#saveChain = result.then(
      () => undefined,
      () => undefined,
    );
    await result;
  }

  // --- entry operations (require unlock) ---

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

  async addEntry(
    input: Omit<VaultEntry, "id" | "createdAt" | "updatedAt">,
    masterPassword: string,
  ): Promise<VaultEntry> {
    this.#assertUnlocked();
    const ts = nowIso();
    const entry: VaultEntry = { id: randomUUID(), createdAt: ts, updatedAt: ts, ...input };
    this.#plaintext!.entries.push(entry);
    await this.#persist(masterPassword);
    return { ...entry };
  }

  async updateEntry(
    id: string,
    patch: Partial<Omit<VaultEntry, "id" | "createdAt">>,
    masterPassword: string,
  ): Promise<VaultEntry> {
    this.#assertUnlocked();
    const e = this.#plaintext!.entries.find((x) => x.id === id);
    if (!e) throw new ValidationError(`no entry with id ${id}`);
    Object.assign(e, patch, { id: e.id, createdAt: e.createdAt, updatedAt: nowIso() });
    await this.#persist(masterPassword);
    return { ...e };
  }

  async deleteEntry(id: string, masterPassword: string): Promise<void> {
    this.#assertUnlocked();
    const before = this.#plaintext!.entries.length;
    this.#plaintext!.entries = this.#plaintext!.entries.filter((x) => x.id !== id);
    if (this.#plaintext!.entries.length === before) {
      throw new ValidationError(`no entry with id ${id}`);
    }
    await this.#persist(masterPassword);
  }

  // --- internals ---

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

  /**
   * Encrypt current state under `masterPassword` and write it atomically.
   * Serialized against this instance so concurrent saves can't interleave.
   * A failed encrypt/write leaves the previous file intact (atomic rename).
   */
  #persist(masterPassword: string): Promise<void> {
    const run = async (): Promise<void> => {
      if (!this.#dek || !this.#vaultId || !this.#kdf || !this.#plaintext) {
        throw new ValidationError("vault state incomplete");
      }
      const kek = await deriveKek(masterPassword, this.#kdf);
      const dekWrapAad = buildDekWrapAad(VERSION, this.#vaultId, this.#kdf);
      const wrappedDek = seal(kek, this.#dek, dekWrapAad);

      const vaultAad = buildVaultAad(VERSION, this.#vaultId);
      const plainBuf = Buffer.from(JSON.stringify(this.#plaintext), "utf8");
      const vault = seal(this.#dek, plainBuf, vaultAad);

      const vf: VaultFile = {
        version: VERSION,
        vaultId: this.#vaultId,
        kdf: this.#kdf,
        wrappedDek,
        vault,
      };
      atomicWriteFileSync(this.#path, serializeVaultFile(vf));
    };
    const result = this.#saveChain.then(run, run);
    this.#saveChain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
