/**
 * Placeholder renderer. Proves the preload bridge is reachable by reading vault
 * status. The real UI (unlock screen, entry list, reveal, generator) is the next
 * checkpoint. No secrets are handled here yet.
 *
 * `window.vault` is the frozen bridge exposed by preload.ts.
 */

import type { VaultBridge } from "../preload.js";

declare global {
  interface Window {
    vault: VaultBridge;
  }
}

async function render(): Promise<void> {
  const el = document.getElementById("status");
  if (!el) return;
  try {
    const status = await window.vault.status();
    el.textContent = status.exists
      ? status.unlocked
        ? "A vault exists and is unlocked."
        : "A vault exists. Locked."
      : "No vault yet. Create one to begin.";
  } catch {
    el.textContent = "Could not reach the vault service.";
  }
}

void render();
