/**
 * Rules for choosing a NEW master password. Everything in the vault rests on it,
 * and the vault file can be attacked offline, so the main process enforces this
 * when creating a vault or changing the password. Unlocking never applies it:
 * vaults made before the rule existed must still open.
 *
 * Pure and dependency-free, so the renderer can show the same message live.
 */

export const MIN_MASTER_LENGTH = 12;
const MIN_DISTINCT_CHARS = 5;

/** What is wrong with a proposed master password, or null if it is acceptable. */
export function masterPasswordProblem(password: string): string | null {
  const chars = [...password];
  if (chars.length < MIN_MASTER_LENGTH) {
    return `Use at least ${MIN_MASTER_LENGTH} characters. A few random words work well.`;
  }
  if (new Set(chars).size < MIN_DISTINCT_CHARS) {
    return "Too repetitive. Use a wider mix of characters.";
  }
  return null;
}
