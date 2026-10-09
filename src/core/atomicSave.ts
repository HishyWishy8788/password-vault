/**
 * Atomic, crash-safe save (DESIGN.md §9).
 *
 * 1. Create a uniquely-named temp file in the SAME directory with O_EXCL and
 *    mode 0600.
 * 2. Write -> fsync(file) -> close(file).
 * 3. rename(temp, dest)  (atomic replacement on one filesystem).
 * 4. fsync(parent directory) where supported.
 * Saves are serialized per destination path by the caller (VaultCore).
 *
 * Atomic replacement and power-loss durability are distinct guarantees: the
 * rename gives atomicity; the directory fsync is what persists the new entry
 * across a power loss on Linux.
 */

import { randomBytes } from "node:crypto";
import { closeSync, constants, fsyncSync, openSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

/** Write `data` to `destPath` atomically and durably. */
export function atomicWriteFileSync(destPath: string, data: Buffer): void {
  const dir = dirname(destPath);
  const tmpPath = join(dir, `.${randomBytes(8).toString("hex")}.tmp`);

  // O_EXCL guarantees we created a fresh file (no symlink/pre-existing target).
  const fd = openSync(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try {
    let offset = 0;
    while (offset < data.length) {
      offset += writeSync(fd, data, offset, data.length - offset);
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }

  try {
    renameSync(tmpPath, destPath);
  } catch (err) {
    // Clean up the temp file if the atomic replace failed; original is untouched.
    try {
      unlinkSync(tmpPath);
    } catch {
      /* ignore */
    }
    throw err;
  }

  // Persist the directory entry (best-effort; not supported on every platform).
  try {
    const dfd = openSync(dir, constants.O_RDONLY);
    try {
      fsyncSync(dfd);
    } finally {
      closeSync(dfd);
    }
  } catch {
    /* directory fsync unsupported here; rename already gave atomicity */
  }
}
