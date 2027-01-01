/**
 * Capture real screenshots of the running app by driving the actual UI (not the
 * IPC API) via Playwright. Dummy data, throwaway --user-data-dir. Writes PNGs to
 * docs/screenshots/. Run after `npm run build`:  node scripts/screenshots.mjs
 */
import electronPath from "electron";
import { _electron as electron } from "playwright-core";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const MAIN = join(root, "dist", "main.js");
const OUT = join(root, "docs", "screenshots");
const DATA = mkdtempSync(join(tmpdir(), "vault-shots-"));
mkdirSync(OUT, { recursive: true });

const app = await electron.launch({ executablePath: electronPath, args: [MAIN, `--user-data-dir=${DATA}`] });
const page = await app.firstWindow();
await page.waitForFunction(() => !!window.vault, null, { timeout: 15000 });
const button = (name) => page.getByRole("button", { name, exact: true });
const label = (name) => page.getByLabel(name, { exact: true });
await page.emulateMedia({ colorScheme: "light" });
await page.setViewportSize({ width: 980, height: 680 });

const shot = async (name) => {
  await page.evaluate(() => document.activeElement?.blur());
  await page.screenshot({ path: join(OUT, name) });
};

const PW = "dummy-master-correct-horse";
await label("Master password").fill(PW);
await label("Type it again").fill(PW);
await shot("01-create.png");
await button("Create vault").click();
await button("Add your first entry").waitFor();

await page.evaluate(async () => {
  const add = (title, username, url, notes = "") =>
    window.vault.addEntry({ title, username, password: `demo-${title}-pw`, url, notes });
  await add("Email", "sam@example.com", "https://mail.example.com");
  await add("Library card", "2900 1234", "https://library.example.com");
  await add("Home Wi-Fi", "", "", "Router is in the hallway cupboard.");
});

// Entries added over the bridge appear after a fresh unlock
await button("Lock").click();
await label("Master password").fill(PW);
await button("Unlock").click();
await button("Add entry").waitFor();
await button("Add entry").click();
await label("Title").fill("GitHub");
await label("Username").fill("octocat");
await label("Website").fill("https://github.com");
await button("Generate").click();
await page.waitForFunction(() => document.querySelector(".mono").value !== "");
await shot("02-add.png");
await button("Save entry").click();
await button("Show").waitFor();
await shot("03-list.png");

await button("Show").click();
await button("Hide").waitFor();
await page.emulateMedia({ colorScheme: "dark" });
await shot("04-detail.png");

await app.close();
rmSync(DATA, { recursive: true, force: true });
console.log("screenshots written to docs/screenshots/");
