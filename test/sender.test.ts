import { describe, expect, it } from "vitest";
import { assertTrustedSender, type ExpectedSender, type SenderInfo } from "../src/ipc/sender.js";
import { ValidationError } from "../src/core/errors.js";

const expected: ExpectedSender = { webContentsId: 7, appUrl: "file:///app/index.html" };
const ok: SenderInfo = { webContentsId: 7, frameUrl: "file:///app/index.html", isMainFrame: true };

describe("assertTrustedSender", () => {
  it("accepts our main frame at the expected url", () => {
    expect(() => assertTrustedSender(ok, expected)).not.toThrow();
  });

  it("rejects a different webContents", () => {
    expect(() => assertTrustedSender({ ...ok, webContentsId: 8 }, expected)).toThrow(ValidationError);
  });

  it("rejects a subframe (iframe)", () => {
    expect(() => assertTrustedSender({ ...ok, isMainFrame: false }, expected)).toThrow(ValidationError);
  });

  it("rejects a missing frame url", () => {
    expect(() => assertTrustedSender({ ...ok, frameUrl: null }, expected)).toThrow(ValidationError);
  });

  it("rejects a frame navigated elsewhere", () => {
    expect(() => assertTrustedSender({ ...ok, frameUrl: "https://evil.example" }, expected)).toThrow(
      ValidationError,
    );
  });
});
