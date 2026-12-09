import { scryptSync } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryUserStore } from "@/lib/testing/in-memory-user-store";
import { needsRehash, verifyPassword } from "./password";
import { EmailTakenError, authenticate, registerUser } from "./users";

const ama = { name: "Ama Mensah", email: "ama@example.com", password: "akwaaba-2026" };

describe("registerUser", () => {
  let store: InMemoryUserStore;
  beforeEach(() => {
    store = new InMemoryUserStore();
  });

  it("creates a user without onboarding done", async () => {
    const user = await registerUser(store, ama);
    expect(user).toEqual({ id: expect.any(String), name: "Ama Mensah", email: "ama@example.com", businessId: null });
  });

  it("never returns the password hash", async () => {
    const user = await registerUser(store, ama);
    expect(user).not.toHaveProperty("passwordHash");
  });

  it("stores a hash that verifies, not the password", async () => {
    const user = await registerUser(store, ama);
    const stored = store.users.get(user.id)!;
    expect(stored.passwordHash).not.toContain(ama.password);
    await expect(verifyPassword(ama.password, stored.passwordHash)).resolves.toBe(true);
  });

  it("rejects an email that is already registered", async () => {
    await registerUser(store, ama);
    await expect(registerUser(store, { ...ama, name: "Someone Else" })).rejects.toBeInstanceOf(EmailTakenError);
    expect(store.users.size).toBe(1);
  });

  it("does not hash when the email is taken", async () => {
    await registerUser(store, ama);
    const create = vi.spyOn(store, "create");
    await expect(registerUser(store, ama)).rejects.toThrow(EmailTakenError);
    expect(create).not.toHaveBeenCalled();
  });

  it("surfaces a race lost at the database as EmailTakenError", async () => {
    // Simulate another request inserting the same email between the check and the insert.
    vi.spyOn(store, "findByEmail").mockResolvedValueOnce(null);
    await registerUser(store, ama);
    vi.spyOn(store, "findByEmail").mockResolvedValueOnce(null);
    await expect(registerUser(store, ama)).rejects.toMatchObject({ code: "EMAIL_TAKEN" });
  });
});

describe("authenticate", () => {
  let store: InMemoryUserStore;
  beforeEach(async () => {
    store = new InMemoryUserStore();
    await registerUser(store, ama);
  });

  it("returns the user for the right email and password", async () => {
    const user = await authenticate(store, { email: ama.email, password: ama.password });
    expect(user).toMatchObject({ email: ama.email, name: ama.name });
    expect(user).not.toHaveProperty("passwordHash");
  });

  it("returns null for a wrong password", async () => {
    await expect(authenticate(store, { email: ama.email, password: "wrong-password" })).resolves.toBeNull();
  });

  it("returns null for an unknown email", async () => {
    await expect(authenticate(store, { email: "kofi@example.com", password: ama.password })).resolves.toBeNull();
  });

  it("includes the business once the user has onboarded", async () => {
    const { id } = (await store.findByEmail(ama.email))!;
    store.setBusiness(id, "biz_1");
    await expect(authenticate(store, { email: ama.email, password: ama.password })).resolves.toMatchObject({
      businessId: "biz_1",
    });
  });

  it("leaves a current hash alone", async () => {
    const update = vi.spyOn(store, "updatePasswordHash");
    await authenticate(store, { email: ama.email, password: ama.password });
    expect(update).not.toHaveBeenCalled();
  });

  it("upgrades a hash made with outdated parameters after a successful sign-in", async () => {
    const { id } = (await store.findByEmail(ama.email))!;
    const salt = Buffer.from("0123456789abcdef");
    const key = scryptSync(ama.password, salt, 64, { N: 1024, r: 8, p: 1 });
    await store.updatePasswordHash(id, ["scrypt", 1024, 8, 1, salt.toString("base64url"), key.toString("base64url")].join("$"));

    await expect(authenticate(store, { email: ama.email, password: ama.password })).resolves.not.toBeNull();

    const upgraded = store.users.get(id)!.passwordHash;
    expect(needsRehash(upgraded)).toBe(false);
    await expect(verifyPassword(ama.password, upgraded)).resolves.toBe(true);
  });

  it("does not upgrade an outdated hash when the password is wrong", async () => {
    const { id } = (await store.findByEmail(ama.email))!;
    const salt = Buffer.from("0123456789abcdef");
    const key = scryptSync(ama.password, salt, 64, { N: 1024, r: 8, p: 1 });
    const old = ["scrypt", 1024, 8, 1, salt.toString("base64url"), key.toString("base64url")].join("$");
    await store.updatePasswordHash(id, old);

    await authenticate(store, { email: ama.email, password: "wrong-password" });
    expect(store.users.get(id)!.passwordHash).toBe(old);
  });
});
