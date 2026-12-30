import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

/** The monorepo root: compose.yaml, the Dockerfile and .env.example live here. */
export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Reads a file by its path from the repo root. */
export function readRepoFile(path: string): string {
  return readFileSync(new URL(path, `file://${REPO_ROOT}`), "utf8");
}

/** The parts of a Compose service these checks look at. */
export interface ComposeService {
  readonly image?: string;
  readonly profiles?: readonly string[];
  readonly build?: { readonly context?: string; readonly target?: string };
  readonly command?: readonly string[];
  readonly environment?: Readonly<Record<string, string>>;
  readonly ports?: readonly string[];
  readonly healthcheck?: { readonly test?: readonly string[]; readonly disable?: boolean };
  readonly depends_on?: Readonly<Record<string, { readonly condition: string }>>;
}

export interface ComposeFile {
  readonly name?: string;
  readonly services: Readonly<Record<string, ComposeService>>;
  readonly volumes?: Readonly<Record<string, unknown>>;
}

/**
 * Parses compose.yaml with YAML merge keys (`<<: *api-environment`) resolved, as Compose
 * does. `${...}` references are left as written.
 */
export function loadCompose(text: string = readRepoFile("compose.yaml")): ComposeFile {
  const parsed: unknown = parse(text, { merge: true });
  if (typeof parsed !== "object" || parsed === null || !("services" in parsed)) {
    throw new Error("compose.yaml has no services");
  }
  return parsed as ComposeFile;
}

/** Every variable a Compose file interpolates, including ones nested in another's default. */
export function interpolatedVariables(text: string): Set<string> {
  return new Set([...text.matchAll(/\$\{([A-Z_][A-Z0-9_]*)/g)].map((match) => match[1]!));
}

/** Every variable .env.example names, set (`FOO=`) or commented out (`# FOO=`). */
export function envExampleVariables(text: string = readRepoFile(".env.example")): Set<string> {
  return new Set([...text.matchAll(/^#?\s*([A-Z_][A-Z0-9_]*)=/gm)].map((match) => match[1]!));
}

/** The default value .env.example gives a variable, from its `FOO=` or `# FOO=` line. */
export function envExampleValue(name: string, text: string = readRepoFile(".env.example")): string | undefined {
  return text.match(new RegExp(`^#?\\s*${name}=(.*)$`, "m"))?.[1]?.trim();
}

/** The stages of a Dockerfile, in order, by their `FROM … AS <name>`. */
export function dockerfileStages(text: string = readRepoFile("Dockerfile")): string[] {
  return [...text.matchAll(/^FROM\s+\S+\s+AS\s+(\S+)\s*$/gim)].map((match) => match[1]!);
}

/** One stage's instructions, from its FROM line up to the next stage's. */
export function dockerfileStage(name: string, text: string = readRepoFile("Dockerfile")): string {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => new RegExp(`^FROM\\s+\\S+\\s+AS\\s+${name}\\s*$`, "i").test(line));
  if (start === -1) throw new Error(`The Dockerfile has no ${name} stage`);
  const next = lines.findIndex((line, index) => index > start && /^FROM\s/i.test(line));
  return lines.slice(start, next === -1 ? undefined : next).join("\n");
}
