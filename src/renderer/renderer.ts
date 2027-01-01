/**
 * Renderer UI (DESIGN.md §4). Dependency-free TypeScript SPA talking to the main
 * process only through the frozen `window.vault` bridge. A revealed password is
 * hidden again after REVEAL_MS; a `generation` counter is bumped on every lock so
 * any IPC result that resolves AFTER a lock is discarded and can never repaint an
 * unlocked view or show a secret.
 *
 * Notices live outside the view, so showing one never rebuilds a form the user
 * is filling in.
 */

import type { VaultBridge } from "../preload.js";
import type { EntryMetadata } from "../core/vault.js";
import { masterPasswordProblem } from "../core/masterPassword.js";
import { errorMessage } from "./messages.js";

declare global {
  interface Window {
    vault: VaultBridge;
  }
}

const vault = window.vault;

const REVEAL_MS = 30_000;
const TOAST_MS = 4_000;
const MASK = "••••••••••••";

type Pane =
  | { kind: "empty" }
  | { kind: "detail"; id: string }
  | { kind: "edit"; id: string }
  | { kind: "add" }
  | { kind: "changePw" };

interface State {
  screen: "loading" | "create" | "unlock" | "vault";
  pane: Pane;
  entries: EntryMetadata[];
  search: string;
  generation: number; // bumped on every lock
}

const state: State = {
  screen: "loading",
  pane: { kind: "empty" },
  entries: [],
  search: "",
  generation: 0,
};

const view = document.getElementById("view")!;
const notice = document.getElementById("notice")!;

// --- tiny DOM helpers (no innerHTML with data; CSP-safe) ---

type Attrs = Record<string, string | boolean>;
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  children: Array<Node | string> = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === "string") node.setAttribute(k, v);
    else if (v) node.setAttribute(k, "");
  }
  node.append(...children);
  return node;
}

function button(label: string, onClick: () => void, cls = ""): HTMLButtonElement {
  const b = el("button", { type: "button", class: cls }, [label]);
  b.addEventListener("click", onClick);
  return b;
}

let fieldCount = 0;
function field<T extends HTMLInputElement | HTMLTextAreaElement>(
  label: string,
  input: T,
  hint?: HTMLElement | string,
): HTMLElement {
  input.id = `field-${(fieldCount += 1)}`;
  const wrap = el("div", { class: "field" }, [el("label", { for: input.id }, [label]), input]);
  if (hint !== undefined) {
    const node = typeof hint === "string" ? el("p", {}, [hint]) : hint;
    node.id = `${input.id}-hint`;
    node.classList.add("hint");
    input.setAttribute("aria-describedby", node.id);
    wrap.append(node);
  }
  return wrap;
}

/** A form that submits once at a time, from its button or the Enter key. */
function form(
  cls: string,
  submitLabel: string,
  children: Node[],
  onSubmit: () => Promise<void>,
  extraActions: Node[] = [],
): HTMLFormElement {
  const submit = el("button", { type: "submit", class: "primary" }, [submitLabel]);
  const node = el("form", { class: cls }, [
    ...children,
    el("div", { class: "actions" }, [submit, ...extraActions]),
  ]);
  node.addEventListener("submit", (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    void guard(onSubmit).finally(() => (submit.disabled = false));
  });
  return node;
}

// --- notices ---

let noticeTimer = 0;
function showNotice(message: string, kind: "error" | "info"): void {
  window.clearTimeout(noticeTimer);
  notice.textContent = message;
  notice.className = kind;
  if (kind === "info") noticeTimer = window.setTimeout(clearNotice, TOAST_MS);
}
function clearNotice(): void {
  window.clearTimeout(noticeTimer);
  notice.textContent = "";
  notice.className = "";
}

// --- lock-safe async wrapper ---

/** Run an async action, dropping its outcome if the vault locked meanwhile. */
async function guard(action: () => Promise<void>): Promise<void> {
  const gen = state.generation;
  clearNotice();
  try {
    await action();
  } catch (err) {
    if (!stale(gen)) showNotice(errorMessage(err), "error");
  }
}

function stale(gen: number): boolean {
  return gen !== state.generation;
}

// --- navigation ---

function openPane(pane: Pane): void {
  state.pane = pane;
  clearNotice();
  render();
}

/** Reload entries and show a pane. Call only from inside guard(). */
async function showVault(pane: Pane): Promise<void> {
  const gen = state.generation;
  const entries = await vault.listEntries();
  if (stale(gen)) return;
  state.entries = entries.sort((a, b) => a.title.localeCompare(b.title));
  state.screen = "vault";
  state.pane = pane;
  render();
}

function onLocked(): void {
  state.generation += 1;
  state.entries = [];
  state.search = "";
  state.pane = { kind: "empty" };
  state.screen = "unlock";
  for (const input of document.querySelectorAll("input, textarea")) {
    (input as HTMLInputElement | HTMLTextAreaElement).value = "";
  }
  render();
  showNotice("Vault locked.", "info");
}

// --- create / unlock ---

function gate(title: string, intro: string, body: HTMLElement): HTMLElement {
  return el("div", { class: "gate" }, [
    el("div", { class: "gate-card" }, [el("h1", {}, [title]), el("p", { class: "intro" }, [intro]), body]),
  ]);
}

function newPasswordFields(label: string): { nodes: Node[]; read: () => string } {
  const password = el("input", { type: "password", autocomplete: "new-password", required: true });
  const confirm = el("input", { type: "password", autocomplete: "new-password", required: true });
  const hint = el("p", {}, []);
  const update = () => {
    const problem = masterPasswordProblem(password.value);
    hint.textContent = problem ?? "Good. There is no way to recover this password, so remember it.";
    hint.classList.toggle("ok", problem === null);
  };
  password.addEventListener("input", update);
  const nodes = [field(label, password, hint), field("Type it again", confirm)];
  update();
  return {
    nodes,
    read: () => {
      const problem = masterPasswordProblem(password.value);
      if (problem !== null) throw new Error(problem);
      if (password.value !== confirm.value) throw new Error("The two passwords do not match.");
      return password.value;
    },
  };
}

function createScreen(): HTMLElement {
  const fields = newPasswordFields("Master password");
  return gate(
    "Create your vault",
    "One password protects everything you store. It stays on this computer.",
    form("", "Create vault", fields.nodes, async () => {
      await vault.create(fields.read());
      await showVault({ kind: "empty" });
    }),
  );
}

function unlockScreen(): HTMLElement {
  const input = el("input", { type: "password", autocomplete: "current-password", required: true, autofocus: true });
  return gate(
    "Unlock your vault",
    "Your passwords are encrypted until you unlock them.",
    form("", "Unlock", [field("Master password", input)], async () => {
      try {
        await vault.unlock(input.value);
      } catch (err) {
        input.select();
        throw err;
      }
      await showVault({ kind: "empty" });
    }),
  );
}

// --- vault: entry list ---

function sidebar(): HTMLElement {
  const search = el("input", {
    type: "search",
    placeholder: "Search",
    "aria-label": "Search entries",
    value: state.search,
  });
  const list = el("ul", { class: "entries" });
  search.addEventListener("input", () => {
    state.search = search.value;
    fillList(list);
  });
  fillList(list);

  return el("aside", { class: "sidebar" }, [
    el("div", { class: "sidebar-top" }, [
      search,
      button("Add entry", () => openPane({ kind: "add" }), "primary"),
    ]),
    list,
    el("div", { class: "sidebar-bottom" }, [
      button("Change master password", () => openPane({ kind: "changePw" }), "quiet"),
      button("Lock", () => void guard(() => vault.lock()), "quiet"),
    ]),
  ]);
}

function fillList(list: HTMLElement): void {
  const q = state.search.trim().toLowerCase();
  const matches = state.entries.filter((e) =>
    [e.title, e.username, e.url].some((text) => text.toLowerCase().includes(q)),
  );
  const openId = "id" in state.pane ? state.pane.id : null;

  list.replaceChildren(
    ...matches.map((e) => {
      const title = e.title || "Untitled";
      const row = button("", () => openPane({ kind: "detail", id: e.id }), "entry");
      if (e.id === openId) row.setAttribute("aria-current", "true");
      row.append(
        el("span", { class: "tile", "aria-hidden": "true" }, [[...title][0]!.toUpperCase()]),
        el("span", { class: "entry-text" }, [
          el("span", { class: "entry-title" }, [title]),
          el("span", { class: "entry-user" }, [e.username || "No username"]),
        ]),
      );
      return el("li", {}, [row]);
    }),
  );
  if (matches.length === 0 && state.entries.length > 0) {
    list.append(el("li", { class: "none" }, [`Nothing matches “${state.search.trim()}”.`]));
  }
}

// --- vault: panes ---

function emptyPane(): HTMLElement {
  return state.entries.length === 0
    ? el("div", { class: "blank" }, [
        el("h2", {}, ["Your vault is empty"]),
        el("p", {}, ["Add your first login. You can generate a strong password for it."]),
        button("Add your first entry", () => openPane({ kind: "add" }), "primary"),
      ])
    : el("div", { class: "blank" }, [el("p", {}, ["Choose an entry to see its details."])]);
}

function detailPane(entry: EntryMetadata): HTMLElement {
  const secret = el("span", { class: "secret" }, [MASK]);
  let hideTimer = 0;
  const reveal = button("Show", () => {
    if (reveal.textContent === "Hide") {
      hide();
      return;
    }
    const gen = state.generation;
    void guard(async () => {
      const { password } = await vault.revealEntry(entry.id);
      if (stale(gen)) return;
      secret.textContent = password || "No password saved";
      reveal.textContent = "Hide";
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(hide, REVEAL_MS);
    });
  });
  function hide(): void {
    window.clearTimeout(hideTimer);
    secret.textContent = MASK;
    reveal.textContent = "Show";
  }
  const copy = button("Copy", () =>
    void guard(async () => {
      await vault.copyPassword(entry.id);
      showNotice("Password copied. It clears from the clipboard in 20 seconds.", "info");
    }),
  );

  const actions = el("div", { class: "actions" });
  const askDelete = button("Delete", () => {
    const confirm = button(
      "Delete permanently",
      () =>
        void guard(async () => {
          await vault.deleteEntry(entry.id);
          await showVault({ kind: "empty" });
          showNotice("Entry deleted.", "info");
        }),
      "danger",
    );
    actions.replaceChildren(confirm, button("Keep it", () => actions.replaceChildren(edit, askDelete)));
    confirm.focus();
  });
  const edit = button("Edit", () => openPane({ kind: "edit", id: entry.id }));
  actions.append(edit, askDelete);

  const row = (label: string, value: Node | string, ...controls: Node[]) =>
    el("div", { class: "detail-row" }, [el("dt", {}, [label]), el("dd", {}, [value, ...controls])]);
  return el("article", { class: "pane-body" }, [
    el("h2", {}, [entry.title || "Untitled"]),
    el("dl", {}, [
      row("Username", entry.username || "Not set"),
      row("Password", secret, el("span", { class: "controls" }, [reveal, copy])),
      row("Website", entry.url || "Not set"),
      row("Notes", entry.notes || "None"),
      row("Last changed", new Date(entry.updatedAt).toLocaleString()),
    ]),
    actions,
  ]);
}

function generator(password: HTMLInputElement): HTMLElement {
  const length = el("input", { type: "range", min: "8", max: "64", value: "20" });
  const count = el("output", {}, ["20"]);
  length.addEventListener("input", () => (count.textContent = length.value));
  const toggle = (label: string) => {
    const box = el("input", { type: "checkbox", checked: true });
    return { box, node: el("label", { class: "toggle" }, [box, label]) };
  };
  const upper = toggle("A–Z");
  const digits = toggle("0–9");
  const symbols = toggle("!@#");

  const generate = button("Generate", () => {
    const gen = state.generation;
    void guard(async () => {
      const result = await vault.generatePassword({
        length: Number(length.value),
        upper: upper.box.checked,
        digits: digits.box.checked,
        symbols: symbols.box.checked,
      });
      if (stale(gen)) return;
      password.value = result.password;
      password.type = "text";
    });
  });
  return el("fieldset", { class: "generator" }, [
    el("legend", {}, ["Generate a password"]),
    el("label", { class: "length" }, ["Length ", count, length]),
    upper.node,
    digits.node,
    symbols.node,
    generate,
  ]);
}

function entryPane(existing: EntryMetadata | null): HTMLElement {
  const text = (value = "") => el("input", { type: "text", autocomplete: "off", value });
  const title = text(existing?.title);
  title.required = true;
  const username = text(existing?.username);
  const url = text(existing?.url);
  const password = el("input", { type: "password", autocomplete: "off", class: "mono" });
  const notes = el("textarea", { rows: "3" });
  notes.value = existing?.notes ?? "";

  const save = async () => {
    const details = { title: title.value, username: username.value, url: url.value, notes: notes.value };
    let id: string;
    if (existing) {
      // The form never receives the stored password, so blank means unchanged.
      const patch = password.value === "" ? details : { ...details, password: password.value };
      ({ id } = await vault.updateEntry(existing.id, patch));
    } else {
      ({ id } = await vault.addEntry({ ...details, password: password.value }));
    }
    password.value = "";
    await showVault({ kind: "detail", id });
  };

  return el("div", { class: "pane-body" }, [
    el("h2", {}, [existing ? `Edit ${existing.title || "entry"}` : "Add entry"]),
    form(
      "",
      existing ? "Save changes" : "Save entry",
      [
        field("Title", title),
        field("Username", username),
        field("Password", password, existing ? "Leave blank to keep the current password." : undefined),
        generator(password),
        field("Website", url),
        field("Notes", notes),
      ],
      save,
      [button("Cancel", () => openPane(existing ? { kind: "detail", id: existing.id } : { kind: "empty" }))],
    ),
  ]);
}

function changePwPane(): HTMLElement {
  const current = el("input", { type: "password", autocomplete: "current-password", required: true });
  const fields = newPasswordFields("New master password");
  return el("div", { class: "pane-body" }, [
    el("h2", {}, ["Change master password"]),
    form(
      "",
      "Change password",
      [field("Current master password", current), ...fields.nodes],
      async () => {
        await vault.changePassword(current.value, fields.read());
        openPane({ kind: "empty" });
        showNotice("Master password changed.", "info");
      },
      [button("Cancel", () => openPane({ kind: "empty" }))],
    ),
  ]);
}

function pane(): HTMLElement {
  const current = state.pane;
  switch (current.kind) {
    case "add":
      return entryPane(null);
    case "changePw":
      return changePwPane();
    case "detail":
    case "edit": {
      const entry = state.entries.find((e) => e.id === current.id);
      if (!entry) return emptyPane();
      return current.kind === "edit" ? entryPane(entry) : detailPane(entry);
    }
    case "empty":
      return emptyPane();
  }
}

function render(): void {
  switch (state.screen) {
    case "loading":
      view.replaceChildren();
      break;
    case "create":
      view.replaceChildren(createScreen());
      break;
    case "unlock":
      view.replaceChildren(unlockScreen());
      break;
    case "vault":
      view.replaceChildren(
        el("div", { class: "shell" }, [sidebar(), el("section", { class: "pane" }, [pane()])]),
      );
      break;
  }
  // Start typing straight away in any form.
  view.querySelector<HTMLInputElement>(".gate input, .pane form input")?.focus();
}

// Clear the UI whenever the vault locks (manual, idle or system).
vault.onLocked(onLocked);

void guard(async () => {
  const status = await vault.status();
  state.screen = status.exists ? "unlock" : "create";
  render();
});
