import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { computeWebhookSignature, verifyWebhookSignature } from "./webhook-signature.js";

const SECRET = "sk_test_0123456789abcdef0123456789abcdef01234567";
const OTHER_SECRET = "sk_test_fedcba9876543210fedcba9876543210fedcba98";
const BODY = '{"event":"charge.success","data":{"id":302961,"reference":"akt-abc123","amount":2500}}';

describe("computeWebhookSignature", () => {
  it("is the hex HMAC-SHA512 of the body keyed with the secret key", () => {
    const expected = createHmac("sha512", SECRET).update(BODY).digest("hex");
    expect(computeWebhookSignature(BODY, SECRET)).toBe(expected);
    expect(computeWebhookSignature(BODY, SECRET)).toMatch(/^[0-9a-f]{128}$/);
  });

  it("gives the same digest for a string and its UTF-8 bytes", () => {
    const body = '{"event":"charge.success","data":{"customer":{"first_name":"Abená"}}}';
    expect(computeWebhookSignature(Buffer.from(body, "utf8"), SECRET)).toBe(computeWebhookSignature(body, SECRET));
  });
});

describe("verifyWebhookSignature", () => {
  const signature = computeWebhookSignature(BODY, SECRET);

  it("accepts the signature Paystack would send", () => {
    expect(verifyWebhookSignature(BODY, signature, SECRET)).toBe(true);
    expect(verifyWebhookSignature(Buffer.from(BODY), signature, SECRET)).toBe(true);
  });

  it("ignores the case of the hex digits", () => {
    expect(verifyWebhookSignature(BODY, signature.toUpperCase(), SECRET)).toBe(true);
  });

  it("rejects a signature made with another integration's key", () => {
    expect(verifyWebhookSignature(BODY, computeWebhookSignature(BODY, OTHER_SECRET), SECRET)).toBe(false);
  });

  it("rejects a body changed by a single character", () => {
    expect(verifyWebhookSignature(BODY.replace("2500", "9500"), signature, SECRET)).toBe(false);
  });

  it("rejects the same event re-serialised with different spacing", () => {
    const reformatted = JSON.stringify(JSON.parse(BODY), null, 2);
    expect(verifyWebhookSignature(reformatted, signature, SECRET)).toBe(false);
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["truncated", signature.slice(0, 127)],
    ["too long", `${signature}00`],
    ["not hex", `${signature.slice(0, 127)}z`],
    ["a SHA-256 digest", createHmac("sha256", SECRET).update(BODY).digest("hex")],
  ])("rejects a %s signature", (_label, header) => {
    expect(verifyWebhookSignature(BODY, header, SECRET)).toBe(false);
  });
});
