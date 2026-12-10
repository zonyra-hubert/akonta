import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SecretBoxError, openSecret, parseEncryptionKey, sealSecret } from "./secret-box.js";

const key = randomBytes(32);
const SECRET = "sk_test_0123456789abcdef0123456789abcdef01234567";

describe("sealSecret / openSecret", () => {
  it("round-trips a secret with the same key and context", () => {
    const sealed = sealSecret(SECRET, key, "biz_1");
    expect(openSecret(sealed, key, "biz_1")).toBe(SECRET);
  });

  it("never contains the plaintext and starts with the version tag", () => {
    const sealed = sealSecret(SECRET, key, "biz_1");
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("sk_test");
    expect(sealed.split(".")).toHaveLength(4);
  });

  it("uses a fresh IV, so sealing twice gives different envelopes", () => {
    expect(sealSecret(SECRET, key, "biz_1")).not.toBe(sealSecret(SECRET, key, "biz_1"));
  });

  it("refuses to open with a different key", () => {
    const sealed = sealSecret(SECRET, key, "biz_1");
    expect(() => openSecret(sealed, randomBytes(32), "biz_1")).toThrow(SecretBoxError);
  });

  it("refuses to open under another context, so rows cannot be swapped between businesses", () => {
    const sealed = sealSecret(SECRET, key, "biz_1");
    expect(() => openSecret(sealed, key, "biz_2")).toThrow(SecretBoxError);
  });

  it("detects a tampered ciphertext", () => {
    const [version, iv, tag, ciphertext] = sealSecret(SECRET, key, "biz_1").split(".");
    const bytes = Buffer.from(ciphertext!, "base64url");
    bytes[0] = bytes[0]! ^ 0xff;
    const forged = [version, iv, tag, bytes.toString("base64url")].join(".");
    expect(() => openSecret(forged, key, "biz_1")).toThrow(SecretBoxError);
  });

  it.each([
    ["plain text", SECRET],
    ["an unknown version", "v2.a.b.c"],
    ["too few parts", "v1.abc.def"],
    ["a short IV", `v1.${Buffer.alloc(4).toString("base64url")}.${Buffer.alloc(16).toString("base64url")}.AA`],
  ])("rejects %s", (_label, sealed) => {
    expect(() => openSecret(sealed, key, "biz_1")).toThrow(SecretBoxError);
  });

  it("refuses keys of the wrong length", () => {
    expect(() => sealSecret(SECRET, randomBytes(16), "biz_1")).toThrow(/32 bytes/);
  });
});

describe("parseEncryptionKey", () => {
  it("decodes a 32-byte base64 key", () => {
    const encoded = key.toString("base64");
    expect(parseEncryptionKey(` ${encoded}\n`).equals(key)).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["too short", randomBytes(16).toString("base64")],
    ["too long", randomBytes(48).toString("base64")],
  ])("rejects a key that is %s", (_label, value) => {
    expect(() => parseEncryptionKey(value)).toThrow(/openssl rand -base64 32/);
  });
});
