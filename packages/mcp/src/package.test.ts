import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

/**
 * Checks what `npm publish` would upload, without uploading anything: a published package that
 * is missing its bin, ships tests or depends on a workspace-only package cannot be fixed once
 * people have installed it, only superseded.
 */
const packageDir = fileURLToPath(new URL("..", import.meta.url));
const built = existsSync(new URL("../dist/cli.js", import.meta.url));

const manifest = z
  .object({
    main: z.string(),
    types: z.string(),
    bin: z.record(z.string(), z.string()),
    exports: z.record(z.string(), z.union([z.string(), z.object({ types: z.string(), default: z.string() })])),
    dependencies: z.record(z.string(), z.string()),
  })
  .parse(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")));

const packResult = z.array(z.object({ files: z.array(z.object({ path: z.string() })) })).length(1);

/** The files the tarball would hold. --ignore-scripts: prepack would rebuild (and rerun these tests). */
function packedFiles(): string[] {
  const output = execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: packageDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 60_000,
  });
  const [result] = packResult.parse(JSON.parse(output));
  return result!.files.map((file) => file.path).sort();
}

/** "./dist/cli.js" → "dist/cli.js", as npm lists it. */
const normalise = (path: string) => path.replace(/^\.\//, "");

describe.skipIf(!built)("published package", () => {
  let files: string[] = [];
  beforeAll(() => {
    files = packedFiles();
  }, 60_000);

  it("holds only the build, the manifest, the README, the licence and the changelog", () => {
    const topLevel = ["package.json", "README.md", "LICENSE", "CHANGELOG.md"];
    for (const required of [...topLevel, "dist/cli.js", "dist/index.js", "dist/index.d.ts"]) {
      expect(files).toContain(required);
    }
    const unexpected = files.filter((path) => !topLevel.includes(path) && !path.startsWith("dist/"));
    expect(unexpected).toEqual([]);
  });

  it("ships no tests, test helpers or sources", () => {
    expect(files.filter((path) => /\.test\.|(^|\/)testing\/|^src\//.test(path))).toEqual([]);
  });

  it("contains every file the manifest points at", () => {
    const targets = [
      manifest.main,
      manifest.types,
      ...Object.values(manifest.bin),
      ...Object.values(manifest.exports).flatMap((target) => (typeof target === "string" ? [target] : [target.types, target.default])),
    ].map(normalise);
    for (const target of targets) {
      expect(files).toContain(target);
    }
  });

  it("makes the bin runnable through npx with a node shebang", () => {
    for (const bin of Object.values(manifest.bin)) {
      const firstLine = readFileSync(new URL(`../${normalise(bin)}`, import.meta.url), "utf8").split("\n", 1)[0];
      expect(firstLine).toBe("#!/usr/bin/env node");
    }
  });

  it("depends only on published packages", () => {
    expect(Object.keys(manifest.dependencies).sort()).toEqual(["@modelcontextprotocol/sdk", "zod"]);
    expect(Object.values(manifest.dependencies).filter((range) => range.startsWith("workspace:"))).toEqual([]);
  });
});
