/** Turn an error that crossed Electron's IPC boundary into text for the user. */
export function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : "";
  const message = raw.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "");
  if (message === "authentication failed") {
    return "Wrong password, or the vault file was changed outside this app.";
  }
  if (message === "" || message === "operation failed") {
    return "Something went wrong. Nothing was changed.";
  }
  return message;
}
