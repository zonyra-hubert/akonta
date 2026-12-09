import { describe, expect, it } from "vitest";
import { SCRYPT_PARAMS, hashPassword, needsRehash, verifyPassword } from "./password";

describe("hashPassword", () => {
  it("produces a self-describing scrypt hash", async () => {
    const hash = await hashPassword("correct horse battery");
    const [prefix, n, r, p, salt, key] = hash.split("$");

    expect(prefix).toBe("scrypt");
    expect([Number(n), Number(r), Number(p)]).toEqual([SCRYPT_PARAMS.N, SCRYPT_PARAMS.r, SCRYPT_PARAMS.p]);
    expect(Buffer.from(salt!, "base64url")).toHaveLength(16);
    expect(Buffer.from(key!, "base64url")).toHaveLength(64);
  });

  it("never contains the password", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash).not.toContain("correct horse battery");
  });

  it("salts every hash, so equal passwords hash differently", async () => {
    const [a, b] = await Promise.all([hashPassword("same-password"), hashPassword("same-password")]);
    expect(a).not.toBe(b);
  });
});

describe("verifyPassword", () => {
  it("accepts the right password", async () => {
    const hash = await hashPassword("akwaaba-2026");
    await expect(verifyPassword("akwaaba-2026", hash)).resolves.toBe(true);
  });

  it("rejects a wrong password", async () => {
    const hash = await hashPassword("akwaaba-2026");
    await expect(verifyPassword("akwaaba-2027", hash)).resolves.toBe(false);
    await expect(verifyPassword("", hash)).resolves.toBe(false);
  });

  it("is case-sensitive", async () => {
    const hash = await hashPassword("Akwaaba-2026");
    await expect(verifyPassword("akwaaba-2026", hash)).resolves.toBe(false);
  });

  it("treats Unicode-equivalent passwords as equal", async () => {
    // "é" as one code point vs "e" + combining acute accent.
    const hash = await hashPassword("café-pass");
    await expect(verifyPassword("café-pass", hash)).resolves.toBe(true);
  });

  it("verifies hashes made with other cost parameters", async () => {
    const hash = await hashPassword("akwaaba-2026");
    const [, , , , salt] = hash.split("$");
    // Re-derive with N = 2^10 by hand to simulate an older, cheaper hash.
    const { scryptSync } = await import("node:crypto");
    const key = scryptSync("akwaaba-2026", Buffer.from(salt!, "base64url"), 64, { N: 1024, r: 8, p: 1 });
    const older = ["scrypt", 1024, 8, 1, salt, key.toString("base64url")].join("$");

    await expect(verifyPassword("akwaaba-2026", older)).resolves.toBe(true);
  });

  it.each([
    ["an empty string", ""],
    ["a bcrypt hash", "$2b$10$abcdefghijklmnopqrstuuvwxyzABCDEFGHIJKLMNOPQRSTUVWXY"],
    ["a wrong prefix", "argon2$16384$8$1$c2FsdA$a2V5"],
    ["missing parts", "scrypt$16384$8$1$c2FsdA"],
    ["extra parts", "scrypt$16384$8$1$c2FsdA$a2V5$extra"],
    ["N not a power of two", "scrypt$1000$8$1$c2FsdA$a2V5"],
    ["N too large", `scrypt$${2 ** 21}$8$1$c2FsdA$a2V5`],
    ["r of zero", "scrypt$16384$0$1$c2FsdA$a2V5"],
    ["a non-numeric p", "scrypt$16384$8$x$c2FsdA$a2V5"],
    ["an empty salt", "scrypt$16384$8$1$$a2V5"],
  ])("returns false for %s instead of throwing", async (_label, stored) => {
    await expect(verifyPassword("anything", stored)).resolves.toBe(false);
  });
});

describe("needsRehash", () => {
  it("is false for a hash made with the current parameters", async () => {
    expect(needsRehash(await hashPassword("akwaaba-2026"))).toBe(false);
  });

  it("is true for older parameters or an unreadable hash", () => {
    expect(needsRehash("scrypt$1024$8$1$c2FsdA$a2V5")).toBe(true);
    expect(needsRehash("not-a-hash")).toBe(true);
  });
});
