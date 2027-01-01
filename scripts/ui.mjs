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

  const label = (name) => page.getByLabel(name, { exact: true });
  const notice = page.locator("#notice");
  const readEntry = () =>
    page.evaluate(async () => {
      const [first] = await window.vault.listEntries();
      return window.vault.revealEntry(first.id);
    });

  // Create
  await label("Master password").fill(PW);
  await label("Type it again").fill(PW + "x");
  await button("Create vault").click();
  await notice.getByText("do not match").waitFor();
  check("a mistyped confirmation does not create a vault",
    !(await page.evaluate(() => window.vault.status())).exists);
  check("an error keeps what was typed", (await label("Master password").inputValue()) === PW);
  await label("Type it again").fill(PW);
  await page.keyboard.press("Enter");

  // Add, with a generated password
  await button("Add your first entry").click();
  await label("Title").fill("GitHub");
  await button("Generate").click();
  await page.waitForFunction(() => document.querySelector(".mono").value !== "");
  const generated = await label("Password").inputValue();
  check("the generator fills in the password", generated.length === 20);
  await button("Save entry").click();
  await page.getByRole("heading", { name: "GitHub" }).waitFor();

  // Reveal
  const secret = page.locator(".secret");
  check("the password starts hidden", !(await secret.innerText()).includes(generated));
  await button("Show").click();
  await button("Hide").waitFor();
  check("Show reveals the password", (await secret.innerText()) === generated);

  // Copying shows a notice that goes away; a form opened meanwhile must survive
  await button("Copy").click();
  await notice.getByText("Password copied").waitFor();
  await button("Edit").click();
  await label("Username").fill("octocat");
  await page.waitForTimeout(4500);
  check("an expiring notice keeps the form", (await label("Username").inputValue()) === "octocat");
  await button("Save changes").click();
  await button("Edit").waitFor();
  let entry = await readEntry();
  check("editing another field saves it", entry.username === "octocat");
  check("editing another field keeps the password", entry.password === generated);

  await button("Edit").click();
  await label("Password").fill("new-password");
  await button("Save changes").click();
  await button("Edit").waitFor();
  entry = await readEntry();
  check("entering a new password replaces the old one", entry.password === "new-password");

  // Search
  await label("Search entries").fill("zzz");
  check("search reports no matches", await page.getByText("Nothing matches").isVisible());
  await label("Search entries").fill("octo");
  check("search finds a username", await page.locator(".entry").isVisible());

  // Lock while a password is showing, then unlock
  await button("Show").click();
  await button("Hide").waitFor();
  await button("Lock").click();
  await button("Unlock").waitFor();
  check("locking removes the password from the page",
    !(await page.content()).includes("new-password"));
  await label("Master password").fill("wrong password");
  await button("Unlock").click();
  await notice.getByText("Wrong password").waitFor();
  check("a wrong password is explained", true);
  await label("Master password").fill(PW);
  await button("Unlock").click();

  // Delete needs a second click
  await page.locator(".entry").click();
  await button("Delete").click();
  await button("Keep it").click();
  check("Keep it cancels a delete", (await page.locator(".entry").count()) === 1);
  await button("Delete").click();
  await button("Delete permanently").click();
  await page.getByText("Your vault is empty").waitFor();
  check("confirming deletes the entry", (await page.locator(".entry").count()) === 0);
} catch (err) {
  check("UI test ran to completion", false, String(err));
} finally {
  await app.close();
  rmSync(DATA, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
