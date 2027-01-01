// Build the Electron app with esbuild (see docs/BUILD.md).
//   dist/main.js            ESM  (Electron 44 supports ESM main)
//   dist/preload.cjs        CJS  (sandboxed preloads must be CommonJS)
//   dist/renderer/renderer.js  ESM (loaded by index.html under CSP script-src 'self')
//   dist/renderer/{index.html,styles.css}   copied verbatim
import { build } from "esbuild";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const outRenderer = join(dist, "renderer");

rmSync(dist, { recursive: true, force: true });
mkdirSync(outRenderer, { recursive: true });

const common = { bundle: true, logLevel: "info", sourcemap: true, target: "node20" };

await build({
  ...common,
  entryPoints: [join(root, "src/main.ts")],
  outfile: join(dist, "main.js"),
  platform: "node",
  format: "esm",
  external: ["electron"],
  // Electron's ESM loader needs .js; keep bare specifiers for electron only.
  banner: { js: "// password-vault main (bundled)" },
});

await build({
  ...common,
  entryPoints: [join(root, "src/preload.ts")],
  outfile: join(dist, "preload.cjs"),
  platform: "node",
  format: "cjs",
  external: ["electron"],
});

await build({
  ...common,
  entryPoints: [join(root, "src/renderer/renderer.ts")],
  outfile: join(outRenderer, "renderer.js"),
  platform: "browser",
  format: "esm",
  target: "es2022",
});

for (const file of ["index.html", "styles.css"]) {
  copyFileSync(join(root, "src/renderer", file), join(outRenderer, file));
}

console.log("build complete -> dist/");
