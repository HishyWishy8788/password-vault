/** Public surface of the headless vault core. */
export { VaultCore } from "./core/vault.js";
export type { VaultEntry, EntryInput, EntryMetadata } from "./core/vault.js";
export { generatePassword } from "./core/generator.js";
export type { GenerateOptions } from "./core/generator.js";
export { AuthError, ValidationError } from "./core/errors.js";
export { buildDekWrapAad, buildVaultAad } from "./core/aad.js";
export type { KdfParams } from "./core/aad.js";
