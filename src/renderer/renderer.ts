/**
 * Renderer UI (DESIGN.md §4). Dependency-free TypeScript SPA talking to the main
 * process only through the frozen `window.vault` bridge. No secret is ever held
 * longer than a reveal; a `generation` counter is bumped on every lock so any
 * IPC result that resolves AFTER a lock is discarded and can never repaint an
 * unlocked view or show a secret.
 */

import type { VaultBridge } from "../preload.js";
import type { EntryMetadata, VaultEntry } from "../core/vault.js";

declare global {
  interface Window {
    vault: VaultBridge;
  }
}

const vault = window.vault;

type View =
  | "loading"
  | "create"
  | "unlock"
  | "list"
  | "detail"
  | "detail-edit"
  | "add"
  | "changePw";

interface State {
  view: View;
  entries: EntryMetadata[];
  selectedId: string | null;
  revealed: { id: string; password: string } | null;
  search: string;
  error: string;
  toast: string;
  generation: number; // bumped on every lock
}

const state: State = {
  view: "loading",
  entries: [],
  selectedId: null,
  revealed: null,
  search: "",
  error: "",
  toast: "",
  generation: 0,
};

const root = () => document.getElementById("app")!;

// --- tiny DOM helpers (no innerHTML with data; CSP-safe) ---

type Attrs = Record<string, string | boolean>;
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  children: Array<Node | string> = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = String(v);
    else if (k === "type" || k === "placeholder" || k === "value" || k === "id")
      node.setAttribute(k, String(v));
    else if (typeof v === "boolean") {
      if (v) node.setAttribute(k, "");
    } else node.setAttribute(k, v);
  }
  for (const c of children) node.append(c);
  return node;
}
function button(label: string, onClick: () => void, cls = ""): HTMLButtonElement {
  const b = el("button", { type: "button", class: cls }, [label]);
  b.addEventListener("click", onClick);
  return b;
}

// --- lock-safe async wrapper ---

/** Run an async action, guarding against results that land after a lock. */
async function guard(action: () => Promise<void>): Promise<void> {
  const gen = state.generation;
  state.error = "";
  try {
    await action();
  } catch (err) {
    if (gen !== state.generation) return; // locked meanwhile; drop the error too
    state.error = err instanceof Error ? err.message : "operation failed";
  }
  if (gen !== state.generation) return; // locked meanwhile; do not repaint
  render();
}

function stale(gen: number): boolean {
  return gen !== state.generation;
}

// --- actions ---

async function init(): Promise<void> {
  const status = await vault.status();
  state.view = status.exists ? "unlock" : "create";
  render();
}

async function refreshList(): Promise<void> {
  state.entries = await vault.listEntries();
  state.view = "list";
  state.selectedId = null;
  state.revealed = null;
}

function wipeSecretsFromInputs(): void {
  for (const inp of Array.from(document.querySelectorAll("input"))) {
    if (inp.type === "password" || inp.dataset["secret"] === "1") inp.value = "";
  }
}

function onLocked(): void {
  state.generation += 1;
  state.entries = [];
  state.selectedId = null;
  state.revealed = null;
  state.search = "";
  state.view = "unlock";
  state.error = "";
  state.toast = "Vault locked.";
  wipeSecretsFromInputs();
  render();
}

function flash(msg: string): void {
  state.toast = msg;
  render();
  const gen = state.generation;
  window.setTimeout(() => {
    if (stale(gen)) return;
    if (state.toast === msg) {
      state.toast = "";
      render();
    }
  }, 3000);
}

// --- views ---

function header(): HTMLElement {
  const bar = el("div", { class: "topbar" }, [el("strong", {}, ["Password Vault"])]);
  if (["list", "detail", "add", "changePw"].includes(state.view)) {
    bar.append(
      button("Entries", () => void guard(refreshList)),
      button("Change master password", () => {
        state.view = "changePw";
        render();
      }),
      button("Lock", () => void guard(async () => vault.lock()), "danger"),
    );
  }
  return bar;
}

function notices(): HTMLElement {
  const wrap = el("div", {});
  if (state.error) wrap.append(el("div", { class: "error" }, [state.error]));
  if (state.toast) wrap.append(el("div", { class: "toast" }, [state.toast]));
  return wrap;
}

function passwordPrompt(title: string, cta: string, onSubmit: (pw: string) => void): HTMLElement {
  const input = el("input", { type: "password", placeholder: "Master password" });
  const form = el("form", {}, [
    el("h2", {}, [title]),
    input,
    button(cta, () => onSubmit(input.value)),
  ]);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    onSubmit(input.value);
  });
  return form;
}

function createView(): HTMLElement {
  return passwordPrompt("Create your vault", "Create vault", (pw) =>
    void guard(async () => {
      await vault.create(pw);
      await refreshList();
    }),
  );
}

function unlockView(): HTMLElement {
  return passwordPrompt("Unlock", "Unlock", (pw) =>
    void guard(async () => {
      await vault.unlock(pw);
      await refreshList();
    }),
  );
}

function listView(): HTMLElement {
  const wrap = el("div", {});
  const searchInput = el("input", { type: "text", placeholder: "Search…", value: state.search });
  searchInput.addEventListener("input", () => {
    state.search = searchInput.value;
    renderList(listEl);
  });
  wrap.append(searchInput, button("+ Add entry", () => {
    state.view = "add";
    render();
  }, "primary"));
  const listEl = el("ul", { class: "entries" });
  renderList(listEl);
  wrap.append(listEl);
  return wrap;
}

function renderList(listEl: HTMLElement): void {
  listEl.replaceChildren();
  const q = state.search.trim().toLowerCase();
  const items = state.entries.filter(
    (e) =>
      q === "" ||
      e.title.toLowerCase().includes(q) ||
      e.username.toLowerCase().includes(q) ||
      e.url.toLowerCase().includes(q),
  );
  if (items.length === 0) {
    listEl.append(el("li", { class: "muted" }, ["No entries."]));
    return;
  }
  for (const e of items) {
    const li = el("li", {}, [
      el("div", { class: "etitle" }, [e.title || "(untitled)"]),
      el("div", { class: "emeta" }, [e.username || ""]),
    ]);
    li.addEventListener("click", () => {
      state.selectedId = e.id;
      state.revealed = null;
      state.view = "detail";
      render();
    });
    listEl.append(li);
  }
}

function entryForm(existing: EntryMetadata | null): HTMLElement {
  const fields = {
    title: el("input", { type: "text", placeholder: "Title", value: existing?.title ?? "" }),
    username: el("input", { type: "text", placeholder: "Username", value: existing?.username ?? "" }),
    password: el("input", {
      type: "password",
      placeholder: existing ? "Password (leave blank to keep the current one)" : "Password",
    }),
    url: el("input", { type: "text", placeholder: "URL", value: existing?.url ?? "" }),
    notes: el("textarea", { placeholder: "Notes" }) as unknown as HTMLInputElement,
  };
  fields.password.dataset["secret"] = "1";
  if (existing?.notes) (fields.notes as unknown as HTMLTextAreaElement).value = existing.notes;

  const gen2 = state.generation;
  const gen = button("Generate", () =>
    void guard(async () => {
      const { password } = await vault.generatePassword({ length: 20 });
      if (stale(gen2)) return;
      fields.password.value = password;
      fields.password.type = "text";
    }),
  );

  const form = el("form", {}, [
    el("h2", {}, [existing ? "Edit entry" : "Add entry"]),
    fields.title,
    fields.username,
    el("div", { class: "row" }, [fields.password, gen]),
    fields.url,
    fields.notes as unknown as Node,
  ]);

  const save = button(existing ? "Save changes" : "Add", () => {
    const input = {
      title: fields.title.value,
      username: fields.username.value,
      password: fields.password.value,
      url: fields.url.value,
      notes: (fields.notes as unknown as HTMLTextAreaElement).value,
    };
    void guard(async () => {
      if (existing) {
        // The form never receives the stored password, so blank means unchanged.
        const { password, ...rest } = input;
        await vault.updateEntry(existing.id, password === "" ? rest : input);
      }
      else await vault.addEntry(input);
      // Wipe the password field before leaving the form.
      fields.password.value = "";
      await refreshList();
    });
  }, "primary");
  const cancel = button("Cancel", () => void guard(refreshList));
  form.append(el("div", { class: "row" }, [save, cancel]));
  form.addEventListener("submit", (e) => e.preventDefault());
  return form;
}

function detailView(): HTMLElement {
  const entry = state.entries.find((e) => e.id === state.selectedId);
  if (!entry) {
    state.view = "list";
    return listView();
  }
  const wrap = el("div", { class: "detail" }, [
    el("h2", {}, [entry.title || "(untitled)"]),
    el("div", {}, [el("span", { class: "label" }, ["Username: "]), entry.username || "—"]),
    el("div", {}, [el("span", { class: "label" }, ["URL: "]), entry.url || "—"]),
    el("div", {}, [el("span", { class: "label" }, ["Notes: "]), entry.notes || "—"]),
  ]);

  const pwLine = el("div", { class: "pwline" }, [el("span", { class: "label" }, ["Password: "])]);
  const pwText = el("span", { class: "pw" }, [
    state.revealed?.id === entry.id ? state.revealed.password : "••••••••",
  ]);
  pwLine.append(pwText);

  const revealBtn = button(state.revealed?.id === entry.id ? "Hide" : "Reveal", () => {
    if (state.revealed?.id === entry.id) {
      state.revealed = null;
      render();
      return;
    }
    void guard(async () => {
      const full: VaultEntry = await vault.revealEntry(entry.id);
      state.revealed = { id: entry.id, password: full.password };
    });
  });
  const copyBtn = button("Copy", () =>
    void guard(async () => {
      await vault.copyPassword(entry.id);
      flash("Password copied — clears in 20s.");
    }),
  );
  pwLine.append(revealBtn, copyBtn);
  wrap.append(pwLine);

  wrap.append(
    el("div", { class: "row" }, [
      button("Edit", () => {
        state.view = "detail-edit";
        render();
      }, "primary"),
      button("Delete", () =>
        void guard(async () => {
          await vault.deleteEntry(entry.id);
          await refreshList();
        }), "danger"),
      button("Back", () => void guard(refreshList)),
    ]),
  );
  return wrap;
}

function changePwView(): HTMLElement {
  const cur = el("input", { type: "password", placeholder: "Current master password" });
  const next = el("input", { type: "password", placeholder: "New master password" });
  const form = el("form", {}, [
    el("h2", {}, ["Change master password"]),
    cur,
    next,
    el("div", { class: "row" }, [
      button("Change", () =>
        void guard(async () => {
          await vault.changePassword(cur.value, next.value);
          cur.value = "";
          next.value = "";
          flash("Master password changed.");
          await refreshList();
        }), "primary"),
      button("Cancel", () => void guard(refreshList)),
    ]),
  ]);
  form.addEventListener("submit", (e) => e.preventDefault());
  return form;
}

function render(): void {
  const app = root();
  app.replaceChildren();
  app.append(header(), notices());
  switch (state.view as string) {
    case "loading":
      app.append(el("p", { class: "muted" }, ["Loading…"]));
      break;
    case "create":
      app.append(createView());
      break;
    case "unlock":
      app.append(unlockView());
      break;
    case "list":
      app.append(listView());
      break;
    case "detail":
      app.append(detailView());
      break;
    case "detail-edit": {
      const e = state.entries.find((x) => x.id === state.selectedId) ?? null;
      app.append(entryForm(e));
      break;
    }
    case "add":
      app.append(entryForm(null));
      break;
    case "changePw":
      app.append(changePwView());
      break;
  }
}

// Clear the UI whenever the vault locks (manual or auto).
vault.onLocked(onLocked);

void guard(init);
