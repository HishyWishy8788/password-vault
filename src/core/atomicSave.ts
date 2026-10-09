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

  // --- PRE-REPLACEMENT phase: destination still holds the OLD contents ---
  // Any throw from here up to and including the rename leaves the destination
  // untouched. The caller treats this as a failed save and rolls back its
  // in-memory state; the on-disk vault remains the previous good version.
  try {
    renameSync(tmpPath, destPath);
  } catch (err) {
    try {
      unlinkSync(tmpPath); // drop the orphaned temp; original is untouched
    } catch {
      /* ignore */
    }
    throw err;
  }

  // --- POST-REPLACEMENT phase: the NEW contents are already installed ---
  // The rename succeeded, so the save has COMMITTED and we must not report
  // failure or roll back. The directory fsync only upgrades durability across a
  // power loss (Linux); if it is unsupported or fails, atomicity still holds and
  // the new file is live. We therefore swallow it rather than throw.
  try {
    const dfd = openSync(dir, constants.O_RDONLY);
    try {
      fsyncSync(dfd);
    } finally {
      closeSync(dfd);
    }
  } catch {
    /* best-effort durability only; the committed replacement stands */
  }
}
