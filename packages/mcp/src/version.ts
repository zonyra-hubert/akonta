import { createRequire } from "node:module";
import { z } from "zod";

/** The name this server reports to MCP clients during initialisation (also the CLI's name). */
export const SERVER_NAME = "paystack-mcp";

const manifestSchema = z.object({
  name: z.string().min(1),
  version: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, "is not a semantic version"),
});

/**
 * package.json sits one level above both src/ (tests) and dist/ (the published build), and npm
 * always ships it, so the version clients see is read from the one place a release bumps.
 */
function readManifest(): z.infer<typeof manifestSchema> {
  const require = createRequire(import.meta.url);
  return manifestSchema.parse(require("../package.json"));
}

const manifest = readManifest();

/** The npm package this code was published as, e.g. for `--help`. */
export const PACKAGE_NAME = manifest.name;

/** The published version, reported to MCP clients and by `--version`. */
export const SERVER_VERSION = manifest.version;
