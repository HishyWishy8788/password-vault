import { describe, expect, it } from "vitest";
import { errorMessage } from "../src/renderer/messages.js";

const ipc = (channel: string, rest: string) =>
  new Error(`Error invoking remote method '${channel}': ${rest}`);

describe("errorMessage", () => {
  it("explains a failed unlock", () => {
    expect(errorMessage(ipc("vault:unlock", "AuthError: authentication failed"))).toMatch(/^Wrong password/);
  });

  it("removes the IPC prefix from validation messages", () => {
    expect(errorMessage(ipc("vault:create", "ValidationError: a vault already exists"))).toBe("a vault already exists");
  });

  it("does not expose unexpected values", () => {
    expect(errorMessage(ipc("entry:add", "Error: operation failed"))).toMatch(/^Something went wrong/);
    expect(errorMessage("boom")).toMatch(/^Something went wrong/);
  });
});
