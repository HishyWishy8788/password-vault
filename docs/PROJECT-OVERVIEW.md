# Project Overview (plain language)

## What this is

A desktop app that stores your passwords in one encrypted file on your own
computer. You pick one **master password**. Everything else is locked behind it.
Nothing leaves your machine — there is no account and no internet connection.

## How it works, step by step

1. **You set a master password.** The app does not store it. Instead it runs your
   password through **Argon2id**, a deliberately slow function, to produce a key.
   "Slow" is the point: it makes guessing your password by brute force expensive.

2. **A separate random key encrypts your data.** Rather than encrypting entries
   directly with the key from your password, the app generates a random
   "vault key" and uses *that* to encrypt everything with **AES-256-GCM** (a
   standard, authenticated cipher). The vault key itself is then locked with the
   key from your password. This is called **envelope encryption**.

   The payoff: when you change your master password, the app only has to re-lock
   the small vault key — it doesn't have to re-encrypt all your entries.

3. **"Authenticated" encryption means tampering is detected.** If anyone edits the
   encrypted file — even one byte — unlocking fails loudly instead of returning
   garbage. The app also checks the file's structure before doing any decryption,
   so a malformed or malicious file is rejected early.

4. **Saving can't corrupt your vault.** The app writes to a temporary file, flushes
   it to disk, then atomically swaps it into place. If the app crashes mid-save,
   your previous vault is untouched.

## Why the app is split in two

Electron apps are really a web page (the **renderer**) plus a Node.js backend
(the **main process**). The web page is the part most exposed to risk, so this app
treats it as untrusted: **the keys and the decrypted vault live only in the main
process**. The UI can't touch them directly — it can only send specific, named
requests (unlock, list, add, reveal, …) across a narrow, validated bridge. The
main process checks who sent each request and that its arguments are well-formed
before doing anything.

## What you can do in it

Create a vault, unlock it, add/search/edit/delete entries, reveal or copy a
password (the copy auto-clears after 20 seconds), generate strong passwords, change
your master password, and lock the vault manually or automatically after
inactivity — which immediately clears anything sensitive from the screen.

## What it deliberately doesn't do

No syncing between devices, no sharing, no browser autofill, no phone app. It is a
focused learning project, not an audited product. Full caveats are in the
[README](../README.md#limitations).
