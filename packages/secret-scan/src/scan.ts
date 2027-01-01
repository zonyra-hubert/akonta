import { ALLOW_MARKER, SECRET_RULES, isForbiddenPath, type SecretRule } from "./rules.js";

/** One secret found in one file. Never carries the secret itself: see {@link redact}. */
export interface Finding {
  readonly path: string;
  /** 1-based; 0 for a file that is forbidden as a whole. */
  readonly line: number;
  readonly column: number;
  readonly ruleId: string;
  readonly description: string;
  /** Enough of the match to find it, never enough to use it. */
  readonly preview: string;
}

/** Files above this are skipped: lockfiles and build output, never hand-written config. */
export const MAX_SCANNED_BYTES = 1_000_000;

/**
 * The first few characters of a match and its length, e.g. `sk_tes… (48 chars)`. Findings end
 * up in CI logs, which are far more widely readable than the repo, so a finding must not become
 * a second leak.
 */
export function redact(match: string): string {
  return `${match.slice(0, 6)}… (${match.length} chars)`;
}

/** Every rule match in `text`, skipping placeholders and lines marked {@link ALLOW_MARKER}. */
export function scanText(path: string, text: string, rules: readonly SecretRule[] = SECRET_RULES): Finding[] {
  const findings: Finding[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((content, index) => {
    if (content.includes(ALLOW_MARKER)) return;
    for (const rule of rules) {
      for (const match of content.matchAll(rule.pattern)) {
        if (rule.isPlaceholder?.(match[0])) continue;
        findings.push({
          path,
          line: index + 1,
          column: (match.index ?? 0) + 1,
          ruleId: rule.id,
          description: rule.description,
          preview: redact(match[0]),
        });
      }
    }
  });
  return findings;
}

/** Reads a tracked file's bytes; injected so tests need no disk. */
export type ReadFile = (path: string) => Promise<Buffer>;

/** True for content with a NUL byte in its first 8 KiB, the way git itself spots binaries. */
export function isBinary(bytes: Buffer): boolean {
  return bytes.subarray(0, 8192).includes(0);
}

/**
 * Scans every path: forbidden files are reported by name (their content is not read), text
 * files by content. Binary and oversized files are skipped.
 */
export async function scanFiles(paths: readonly string[], readFile: ReadFile): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const path of paths) {
    if (isForbiddenPath(path)) {
      findings.push({
        path,
        line: 0,
        column: 0,
        ruleId: "secrets-file",
        description: "Secrets file tracked by git: `git rm --cached` it, rotate what it holds and keep it in .gitignore",
        preview: path.split("/").pop() ?? path,
      });
      continue;
    }
    const bytes = await readFile(path);
    if (bytes.length > MAX_SCANNED_BYTES || isBinary(bytes)) continue;
    findings.push(...scanText(path, bytes.toString("utf8")));
  }
  return findings;
}

/** `path:line:column rule-id preview` lines plus the advice for each rule hit, for a terminal. */
export function formatFindings(findings: readonly Finding[]): string {
  return findings
    .map((finding) => {
      const where = finding.line > 0 ? `${finding.path}:${finding.line}:${finding.column}` : finding.path;
      return `${where}  ${finding.ruleId}  ${finding.preview}\n    ${finding.description}`;
    })
    .join("\n");
}
