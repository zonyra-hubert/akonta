#!/usr/bin/env node
/**
 * `pnpm secrets:scan`: scans every file git tracks (staged included, ignored files never) and
 * exits 1 if any holds a credential or is a secrets file. Runs from anywhere in the repo.
 */
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { formatFindings, scanFiles } from "./scan.js";

/** The repo root and every tracked path in it, NUL-separated so odd file names survive. */
function trackedFiles(): { root: string; paths: string[] } {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const listing = execFileSync("git", ["ls-files", "-z", "--cached"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { root, paths: listing.split("\0").filter((entry) => entry !== "") };
}

async function main(): Promise<number> {
  const { root, paths } = trackedFiles();
  const findings = await scanFiles(paths, async (file) => {
    try {
      return await readFile(path.join(root, file));
    } catch {
      // Tracked but deleted in the working tree: nothing left to leak from here.
      return Buffer.alloc(0);
    }
  });
  if (findings.length === 0) {
    console.log(`secret-scan: ${paths.length} tracked files, no secrets found`);
    return 0;
  }
  console.error(`secret-scan: ${findings.length} possible secret(s) in tracked files\n`);
  console.error(formatFindings(findings));
  console.error("\nA key that reached git is compromised even after the commit is removed: rotate it first.");
  return 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`secret-scan: could not run (${error instanceof Error ? error.message : String(error)})`);
    process.exit(2);
  },
);
