/**
 * End-to-end test of the real UI: clicks and types like a user, where smoke.mjs
 * calls the preload bridge directly. Dummy data, throwaway --user-data-dir.
 *
 * Run:  npm run test:ui   (after `npm run build`)
 */
import electronPath from "electron";
import { _electron as electron } from "playwright-core";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const DATA = mkdtempSync(join(tmpdir(), "vault-ui-"));
const PW = "dummy-master-correct-horse";
let failures = 0;

function check(name, ok, detail = "") {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

const app = await electron.launch({
  executablePath: electronPath,
  args: [join(root, "dist", "main.js"), `--user-data-dir=${DATA}`],
});
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(10_000);
  const button = (name) => page.getByRole("button", { name, exact: true });

  await page.getByPlaceholder("Master password").fill(PW);
  await button("Create vault").click();

  await button("+ Add entry").click();
  await page.getByPlaceholder("Title").fill("GitHub");
  await page.getByPlaceholder("Password").fill("original-password");
  await button("Add").click();

  await page.getByText("GitHub").click();
  await button("Edit").click();
  await page.getByPlaceholder("Username").fill("octocat");
  await button("Save changes").click();
  await button("+ Add entry").waitFor();

  const readEntry = () =>
    page.evaluate(async () => {
      const [first] = await window.vault.listEntries();
      return window.vault.revealEntry(first.id);
    });
  let entry = await readEntry();
  check("editing another field saves it", entry.username === "octocat");
  check("editing another field keeps the password", entry.password === "original-password",
    JSON.stringify(entry.password));

  await page.getByText("GitHub").click();
  await button("Edit").click();
  await page.getByPlaceholder("Password").fill("new-password");
  await button("Save changes").click();
  await button("+ Add entry").waitFor();
  entry = await readEntry();
  check("entering a new password replaces the old one", entry.password === "new-password");
} catch (err) {
  check("UI test ran to completion", false, String(err));
} finally {
  await app.close();
  rmSync(DATA, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
