import { describe, expect, it } from "vitest";
import { buildDekWrapAad, buildVaultAad } from "../src/core/aad.js";
import { KDF_ALGO } from "../src/core/constants.js";

/**
 * Frozen byte fixtures from DESIGN.md §8. Any accidental change to the AAD
 * layout fails here. Inputs:
 *   version=1, vaultId=00..0F, salt=10..1F, algo="argon2id", m=65536, t=3, p=1
 */

const vaultId = Buffer.from("000102030405060708090a0b0c0d0e0f", "hex");
const salt = Buffer.from("101112131415161718191a1b1c1d1e1f", "hex");

// Assembled from the labeled parts in DESIGN.md §8 so the pinning is auditable.
const EXPECTED_DEKWRAP = [
  "504d5631", // MAGIC "PMV1"
  "00000008", "64656b2d77726170", // field("dek-wrap")
  "0001", // u16be(version=1)
  "00000010", "000102030405060708090a0b0c0d0e0f", // field(vaultId)
  "00000008", "6172676f6e326964", // field("argon2id")
  "00000010", "101112131415161718191a1b1c1d1e1f", // field(salt)
  "00010000", // u32be(m=65536)
  "00000003", // u32be(t=3)
  "00000001", // u32be(p=1)
].join("");

const EXPECTED_VAULT = [
  "504d5631", // MAGIC
  "0000000a", "7661756c742d64617461", // field("vault-data")
  "0001", // u16be(version=1)
  "00000010", "000102030405060708090a0b0c0d0e0f", // field(vaultId)
].join("");

describe("AAD byte fixtures (DESIGN.md §8)", () => {
  it("AAD_dekwrap matches the 82-byte fixture", () => {
    const aad = buildDekWrapAad(1, vaultId, { algo: KDF_ALGO, salt, m: 65536, t: 3, p: 1 });
    expect(aad.length).toBe(82);
    expect(aad.toString("hex")).toBe(EXPECTED_DEKWRAP);
  });

  it("AAD_vault matches the 40-byte fixture", () => {
    const aad = buildVaultAad(1, vaultId);
    expect(aad.length).toBe(40);
    expect(aad.toString("hex")).toBe(EXPECTED_VAULT);
  });

  it("the two AADs are never equal (domain separation)", () => {
    const a = buildDekWrapAad(1, vaultId, { algo: KDF_ALGO, salt, m: 65536, t: 3, p: 1 });
    const b = buildVaultAad(1, vaultId);
    expect(a.equals(b)).toBe(false);
  });
});
