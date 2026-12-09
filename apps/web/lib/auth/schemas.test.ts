import { describe, expect, it } from "vitest";
import { signInSchema, signUpSchema } from "./schemas";

const validSignUp = { name: "Ama Mensah", email: "ama@example.com", password: "akwaaba-2026" };

describe("signUpSchema", () => {
  it("accepts a valid sign-up", () => {
    expect(signUpSchema.parse(validSignUp)).toEqual(validSignUp);
  });

  it("normalises the email to trimmed lower case", () => {
    const parsed = signUpSchema.parse({ ...validSignUp, email: "  Ama@Example.COM " });
    expect(parsed.email).toBe("ama@example.com");
  });

  it("trims the name", () => {
    expect(signUpSchema.parse({ ...validSignUp, name: "  Ama Mensah  " }).name).toBe("Ama Mensah");
  });

  it("keeps the password exactly as typed, spaces included", () => {
    const password = "  spaced out  ";
    expect(signUpSchema.parse({ ...validSignUp, password }).password).toBe(password);
  });

  it.each([
    ["a missing name", { name: undefined }, "name"],
    ["a blank name", { name: "   " }, "name"],
    ["a name over 80 characters", { name: "a".repeat(81) }, "name"],
    ["a missing email", { email: undefined }, "email"],
    ["an invalid email", { email: "ama-at-example.com" }, "email"],
    ["an email over 254 characters", { email: `${"a".repeat(250)}@x.com` }, "email"],
    ["a 7-character password", { password: "1234567" }, "password"],
    ["a password over 128 characters", { password: "p".repeat(129) }, "password"],
    ["a password of only spaces", { password: "         " }, "password"],
  ])("rejects %s", (_label, override, field) => {
    const result = signUpSchema.safeParse({ ...validSignUp, ...override });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path[0])).toContain(field);
  });

  it("accepts passwords at the length limits", () => {
    expect(signUpSchema.safeParse({ ...validSignUp, password: "p".repeat(8) }).success).toBe(true);
    expect(signUpSchema.safeParse({ ...validSignUp, password: "p".repeat(128) }).success).toBe(true);
  });
});

describe("signInSchema", () => {
  it("accepts any non-empty password, even one shorter than today's minimum", () => {
    expect(signInSchema.parse({ email: "AMA@example.com", password: "short" })).toEqual({
      email: "ama@example.com",
      password: "short",
    });
  });

  it("rejects an empty or oversized password", () => {
    expect(signInSchema.safeParse({ email: "ama@example.com", password: "" }).success).toBe(false);
    expect(signInSchema.safeParse({ email: "ama@example.com", password: "p".repeat(129) }).success).toBe(false);
  });

  it("rejects an invalid email", () => {
    expect(signInSchema.safeParse({ email: "nope", password: "akwaaba-2026" }).success).toBe(false);
  });
});
