import { describe, expect, it } from "vitest";
import { dockerfileStage, dockerfileStages, readRepoFile } from "./repo.js";

const dockerfile = readRepoFile("Dockerfile");
const RUNTIME = ["api", "web", "migrate"];

/** The last value a stage gives CMD, as the JSON array it is written as. */
const cmd = (stage: string) => JSON.parse(dockerfileStage(stage).match(/^CMD (\[.*\])$/m)?.[1] ?? "null") as unknown;

describe("Dockerfile", () => {
  it("builds once and starts every runtime image from the slim base", () => {
    expect(dockerfileStages()).toEqual(["base", "build", "api-bundle", "api", "migrate-bundle", "migrate", "web"]);
    for (const stage of RUNTIME) expect(dockerfileStage(stage), stage).toMatch(new RegExp(`^FROM base AS ${stage}$`, "m"));
  });

  it("pins Node to the major version in .nvmrc", () => {
    expect(dockerfile).toMatch(new RegExp(`^ARG NODE_VERSION=${readRepoFile(".nvmrc").trim()}$`, "m"));
  });

  it("installs from the lockfile exactly", () => {
    expect(dockerfile).toContain("pnpm fetch --frozen-lockfile");
    expect(dockerfile).toContain("pnpm install --frozen-lockfile --offline");
  });

  it("runs every runtime image as the unprivileged node user", () => {
    for (const stage of RUNTIME) expect(dockerfileStage(stage), stage).toMatch(/^USER node$/m);
  });

  it("bakes in no secrets: every secret is read at run time", () => {
    expect(dockerfile).not.toMatch(/^(ARG|ENV)\s+[^\n]*(SECRET|_KEY|PASSWORD|DATABASE_URL)/im);
  });

  it("starts the API and worker as the API package's start scripts do", () => {
    const { scripts } = JSON.parse(readRepoFile("apps/api/package.json")) as { scripts: Record<string, string> };
    expect(cmd("api")).toEqual(["node", "dist/index.js"]);
    expect(scripts.start).toMatch(/ dist\/index\.js$/);
    // compose.yaml runs the worker from the API image with this file.
    expect(scripts["start:worker"]).toMatch(/ dist\/worker\.js$/);
  });

  it("builds the web app as a standalone server and serves it with its static assets", () => {
    expect(dockerfileStage("build")).toContain("NEXT_OUTPUT=standalone");
    expect(readRepoFile("apps/web/next.config.ts")).toContain('process.env.NEXT_OUTPUT === "standalone"');
    expect(dockerfileStage("web")).toContain("/app/apps/web/.next/static ./apps/web/.next/static");
    expect(cmd("web")).toEqual(["node", "apps/web/server.js"]);
  });

  it("applies migrations with Prisma and fetches its engine at build time", () => {
    expect(cmd("migrate")).toEqual(["node_modules/.bin/prisma", "migrate", "deploy"]);
    expect(dockerfileStage("migrate")).toMatch(/^RUN node_modules\/\.bin\/prisma --version$/m);
  });
});

describe(".dockerignore", () => {
  const patterns = readRepoFile(".dockerignore")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));

  it("keeps .env files and local builds out of the build context", () => {
    expect(patterns).toEqual(
      expect.arrayContaining([".env", ".env.*", "**/node_modules", "**/.next", "**/dist", ".git"]),
    );
    expect(patterns).toContain("!.env.example");
  });

  it("keeps every workspace, since a frozen install needs each package.json in the lockfile", () => {
    const workspaces = [...readRepoFile("pnpm-workspace.yaml").matchAll(/^\s+- "([^"]+)"$/gm)].map((m) => m[1]!);
    expect(workspaces.length).toBeGreaterThan(0);
    for (const workspace of workspaces) {
      const root = workspace.replace(/\/\*$/, "");
      expect(patterns, workspace).not.toContain(root);
    }
  });
});
