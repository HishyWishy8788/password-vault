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
await page.waitForSelector("text=Create your vault");

const shot = (name) => page.screenshot({ path: join(OUT, name) });

// 1) Create screen
await shot("01-create.png");

// Create the vault through the UI
await page.getByPlaceholder("Master password").fill("dummy-master-correct-horse");
await page.getByRole("button", { name: "Create vault" }).click();
await page.waitForSelector("text=+ Add entry");

// 2) Add-entry form
await page.getByRole("button", { name: "+ Add entry" }).click();
await page.getByPlaceholder("Title").fill("GitHub");
await page.getByPlaceholder("Username").fill("octocat");
await page.getByPlaceholder("Password").fill("p@ss-1234-demo");
await page.getByPlaceholder("URL").fill("https://github.com");
await shot("02-add.png");
await page.getByRole("button", { name: "Add" }).first().click();
await page.waitForSelector("text=+ Add entry");

// Add a second entry so the list looks real
await page.getByRole("button", { name: "+ Add entry" }).click();
await page.getByPlaceholder("Title").fill("Email");
await page.getByPlaceholder("Username").fill("hisham@example.com");
await page.getByPlaceholder("Password").fill("another-demo-pw");
await page.getByRole("button", { name: "Add" }).first().click();
await page.waitForSelector("text=+ Add entry");

// 3) Entry list
await shot("03-list.png");

// 4) Detail + reveal
await page.getByText("GitHub").click();
await page.waitForSelector("text=Reveal");
await page.getByRole("button", { name: "Reveal" }).click();
await page.waitForTimeout(200);
await shot("04-detail.png");

await app.close();
rmSync(DATA, { recursive: true, force: true });
console.log("screenshots written to docs/screenshots/");
