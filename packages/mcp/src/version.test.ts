import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PACKAGE_NAME, SERVER_NAME, SERVER_VERSION } from "./version.js";

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  name: string;
  version: string;
  bin: Record<string, string>;
};

describe("version", () => {
  it("reports the version and name from package.json", () => {
    expect(SERVER_VERSION).toBe(manifest.version);
    expect(PACKAGE_NAME).toBe(manifest.name);
  });

  it("names the server after the command the package installs", () => {
    expect(Object.keys(manifest.bin)).toEqual([SERVER_NAME]);
  });
});
