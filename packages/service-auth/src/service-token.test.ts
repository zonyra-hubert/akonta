import { SignJWT, UnsecuredJWT } from "jose";
import { describe, expect, it } from "vitest";
import {
  SERVICE_TOKEN_AUDIENCE,
  SERVICE_TOKEN_ISSUER,
  ServiceTokenError,
  deriveServiceTokenKey,
  signServiceToken,
  verifyServiceToken,
} from "./service-token.js";

const key = deriveServiceTokenKey("test-auth-secret-of-reasonable-length");
const NOW = new Date("2026-12-10T12:00:00Z");

async function reasonFor(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ServiceTokenError) return error.reason;
    throw error;
  }
  throw new Error("expected verification to fail");
}

describe("deriveServiceTokenKey", () => {
  it("is deterministic and 32 bytes", () => {
    const again = deriveServiceTokenKey("test-auth-secret-of-reasonable-length");
    expect(key).toHaveLength(32);
    expect(Buffer.from(again).equals(Buffer.from(key))).toBe(true);
  });

  it("differs from the raw secret and between secrets", () => {
    const other = deriveServiceTokenKey("another-auth-secret-of-good-length");
    expect(Buffer.from(other).equals(Buffer.from(key))).toBe(false);
  });

  it.each([undefined, "", "short"])("refuses a missing or weak secret (%s)", (secret) => {
    expect(() => deriveServiceTokenKey(secret)).toThrow(/AUTH_SECRET/);
  });
});

describe("signServiceToken / verifyServiceToken", () => {
  it("round-trips the user id", async () => {
    const token = await signServiceToken({ userId: "user_1" }, key, { now: NOW });
    await expect(verifyServiceToken(token, key, { now: NOW })).resolves.toEqual({ userId: "user_1" });
  });

  it("refuses an empty user id", async () => {
    await expect(signServiceToken({ userId: "" }, key)).rejects.toThrow(/userId/);
  });

  it("accepts a token until it expires, allowing small clock skew", async () => {
    const token = await signServiceToken({ userId: "user_1" }, key, { now: NOW, ttlSeconds: 60 });
    const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1000);
    await expect(verifyServiceToken(token, key, { now: at(63) })).resolves.toBeTruthy();
    expect(await reasonFor(verifyServiceToken(token, key, { now: at(120) }))).toBe("expired");
  });

  it("rejects a token signed with another key", async () => {
    const otherKey = deriveServiceTokenKey("someone-elses-auth-secret-value");
    const token = await signServiceToken({ userId: "user_1" }, otherKey, { now: NOW });
    expect(await reasonFor(verifyServiceToken(token, key, { now: NOW }))).toBe("invalid");
  });

  it("rejects a token for another audience", async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("user_1")
      .setIssuer(SERVICE_TOKEN_ISSUER)
      .setAudience("some-other-service")
      .setIssuedAt()
      .setExpirationTime("1m")
      .sign(key);
    expect(await reasonFor(verifyServiceToken(token, key))).toBe("invalid");
  });

  it("rejects a token without a subject", async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(SERVICE_TOKEN_ISSUER)
      .setAudience(SERVICE_TOKEN_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime("1m")
      .sign(key);
    expect(await reasonFor(verifyServiceToken(token, key))).toBe("invalid");
  });

  it("rejects an unsigned alg:none token", async () => {
    const token = new UnsecuredJWT({})
      .setSubject("user_1")
      .setIssuer(SERVICE_TOKEN_ISSUER)
      .setAudience(SERVICE_TOKEN_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime("1m")
      .encode();
    expect(await reasonFor(verifyServiceToken(token, key))).toBe("invalid");
  });

  it("rejects a tampered payload", async () => {
    const token = await signServiceToken({ userId: "user_1" }, key, { now: NOW });
    const [header, , signature] = token.split(".");
    const payload = Buffer.from(
      JSON.stringify({ sub: "user_2", iss: SERVICE_TOKEN_ISSUER, aud: SERVICE_TOKEN_AUDIENCE }),
    ).toString("base64url");
    expect(await reasonFor(verifyServiceToken(`${header}.${payload}.${signature}`, key, { now: NOW }))).toBe(
      "invalid",
    );
  });

  it("rejects garbage", async () => {
    expect(await reasonFor(verifyServiceToken("not-a-jwt", key))).toBe("invalid");
  });
});
