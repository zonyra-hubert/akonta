import { describe, expect, it } from "vitest";
import { parseCliArgs, usage } from "./args.js";
import { PACKAGE_NAME, SERVER_VERSION } from "./version.js";

describe("parseCliArgs", () => {
  it("serves when given no arguments", () => {
    expect(parseCliArgs([])).toEqual({ kind: "serve" });
  });

  it.each([["--help"], ["-h"]])("asks for help with %s", (flag) => {
    expect(parseCliArgs([flag])).toEqual({ kind: "help" });
  });

  it.each([["--version"], ["-v"]])("asks for the version with %s", (flag) => {
    expect(parseCliArgs([flag])).toEqual({ kind: "version" });
  });

  it("prefers help when both flags are given", () => {
    expect(parseCliArgs(["--version", "--help"])).toEqual({ kind: "help" });
  });

  it("refuses unknown flags instead of ignoring them", () => {
    const command = parseCliArgs(["--secret-key", "sk_test_x"]);
    expect(command.kind).toBe("invalid");
  });

  it("refuses positional arguments, since config comes only from the environment", () => {
    expect(parseCliArgs(["serve"]).kind).toBe("invalid");
  });

  it("refuses a value passed to a boolean flag", () => {
    expect(parseCliArgs(["--help=yes"]).kind).toBe("invalid");
  });
});

describe("usage", () => {
  it("names the version, every setting and the npx command", () => {
    const text = usage();
    expect(text).toContain(SERVER_VERSION);
    for (const name of ["PAYSTACK_SECRET_KEY", "PAYSTACK_ALLOW_LIVE", "PAYSTACK_TIMEOUT_MS", "PAYSTACK_BASE_URL"]) {
      expect(text).toContain(name);
    }
    expect(text).toContain(`npx -y ${PACKAGE_NAME}`);
  });
});
