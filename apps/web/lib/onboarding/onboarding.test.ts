import { beforeEach, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { registerUser, type AppUser } from "@/lib/auth/users";
import { InMemoryOnboardingStore } from "@/lib/testing/in-memory-onboarding-store";
import { InMemoryUserStore } from "@/lib/testing/in-memory-user-store";
import { AlreadyOnboardedError, OwnerNotFoundError, onboardBusiness } from "./onboarding";

describe("onboardBusiness", () => {
  let users: InMemoryUserStore;
  let store: InMemoryOnboardingStore;
  let owner: AppUser;

  beforeEach(async () => {
    users = new InMemoryUserStore();
    store = new InMemoryOnboardingStore(users);
    owner = await registerUser(users, { name: "Ama Mensah", email: "ama@example.com", password: "akwaaba-2026" });
  });

  it("creates a GHS business and links it to the owner", async () => {
    const business = await onboardBusiness(store, owner, { name: "Ama's Kitchen" });

    expect(business).toEqual({ id: expect.any(String), name: "Ama's Kitchen", currency: "GHS" });
    expect((await users.findById(owner.id))?.businessId).toBe(business.id);
  });

  it("stores the normalised name", async () => {
    const business = await onboardBusiness(store, owner, { name: "  Ama's   Kitchen " });
    expect(business.name).toBe("Ama's Kitchen");
  });

  it("rejects invalid details without touching the store", async () => {
    const create = vi.spyOn(store, "createBusinessForOwner");
    await expect(onboardBusiness(store, owner, { name: "A" })).rejects.toBeInstanceOf(ZodError);
    await expect(onboardBusiness(store, owner, null)).rejects.toBeInstanceOf(ZodError);
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses a second business, checking the session copy of the user first", async () => {
    await onboardBusiness(store, owner, { name: "Ama's Kitchen" });
    const create = vi.spyOn(store, "createBusinessForOwner");

    const onboarded = (await users.findById(owner.id))!;
    await expect(onboardBusiness(store, onboarded, { name: "Second Shop" })).rejects.toBeInstanceOf(
      AlreadyOnboardedError,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses a second business even when the caller's copy of the user is stale", async () => {
    await onboardBusiness(store, owner, { name: "Ama's Kitchen" });
    // `owner` still says businessId: null, like a request that loaded it before the first finished.
    await expect(onboardBusiness(store, owner, { name: "Second Shop" })).rejects.toMatchObject({
      code: "ALREADY_ONBOARDED",
    });
    expect(store.businesses.size).toBe(1);
  });

  it("fails when the owner no longer exists", async () => {
    await expect(
      onboardBusiness(store, { id: "user_missing", businessId: null }, { name: "Ama's Kitchen" }),
    ).rejects.toBeInstanceOf(OwnerNotFoundError);
  });
});
