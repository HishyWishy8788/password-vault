/**
 * End-to-end smoke test of the REAL Electron app: launches dist/main.js, drives
 * the actual preload bridge + IPC path, and verifies persistence across a
 * restart. Uses dummy credentials and a throwaway --user-data-dir (never touches
 * a real vault). Exits non-zero on any failure.
 *
 * Run:  node scripts/smoke.mjs   (after `npm run build`)
 */
import electronPath from "electron";
import { _electron as electron } from "playwright-core";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const MAIN = join(root, "dist", "main.js");
const DATA = mkdtempSync(join(tmpdir(), "vault-smoke-"));
const PW = "dummy-master-correct-horse";
const results = [];
let failed = false;

function check(name, cond, detail = "") {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed = true;
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

async function launch() {
  const app = await electron.launch({ executablePath: electronPath, args: [MAIN, `--user-data-dir=${DATA}`] });
  const page = await app.firstWindow();
  await page.waitForFunction(() => !!window.vault, null, { timeout: 15000 });
  return { app, page };
}

try {
  if (!existsSync(MAIN)) throw new Error(`missing ${MAIN} — run "npm run build" first`);

  // --- Launch 1: create, add, reveal, copy, wrong-pw, lock ---
  let { app, page } = await launch();

  const status0 = await page.evaluate(() => window.vault.status());
  check("fresh launch reports no vault", status0.exists === false && status0.unlocked === false,
    JSON.stringify(status0));

  await page.evaluate((pw) => window.vault.create(pw), PW);
  const status1 = await page.evaluate(() => window.vault.status());
  check("vault created and unlocked", status1.exists === true && status1.unlocked === true);

  const added = await page.evaluate(
    () => window.vault.addEntry({ title: "GitHub", username: "octocat", password: "p@ss-1234", url: "https://github.com", notes: "" }),
  );
  check("addEntry returns metadata without password", added && added.id && !("password" in added),
    Object.keys(added || {}).join(","));

  const list1 = await page.evaluate(() => window.vault.listEntries());
  check("listEntries returns the entry (metadata only)", list1.length === 1 && !("password" in list1[0]));

  const revealed = await page.evaluate((id) => window.vault.revealEntry(id), added.id);
  check("revealEntry returns the real password", revealed.password === "p@ss-1234");

  const copyErr = await page.evaluate((id) =>
    window.vault.copyPassword(id).then(() => null).catch((e) => String(e)), added.id);
  check("copyPassword (main-process clipboard) succeeds", copyErr === null, copyErr || "");

  const wrong = await page.evaluate(() =>
    window.vault.unlock("not-the-password").then(() => "unexpectedly-unlocked").catch((e) => "rejected"));
  check("unlock with wrong password is rejected", wrong === "rejected");

  await page.evaluate(() => window.vault.lock());
  const status2 = await page.evaluate(() => window.vault.status());
  check("after lock, vault reports locked", status2.unlocked === false);

  const listLocked = await page.evaluate(() =>
    window.vault.listEntries().then(() => "unexpectedly-listed").catch(() => "rejected"));
  check("listing while locked is rejected", listLocked === "rejected");

  await app.close();

  // --- Launch 2: persistence after close & reopen ---
  ({ app, page } = await launch());
  const status3 = await page.evaluate(() => window.vault.status());
  check("reopened app finds the persisted vault", status3.exists === true && status3.unlocked === false,
    JSON.stringify(status3));

  await page.evaluate((pw) => window.vault.unlock(pw), PW);
  const list2 = await page.evaluate(() => window.vault.listEntries());
  check("entry persisted across restart", list2.length === 1 && list2[0].title === "GitHub",
    JSON.stringify(list2));

  const revealed2 = await page.evaluate((id) => window.vault.revealEntry(id), list2[0].id);
  check("persisted password decrypts correctly", revealed2.password === "p@ss-1234");

  await app.close();
} catch (err) {
  check("smoke harness ran to completion", false, String(err && err.stack ? err.stack : err));
} finally {
  rmSync(DATA, { recursive: true, force: true });
}

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
