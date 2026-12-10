import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

const base = {
  AUTH_SECRET: "a-long-enough-auth-secret-value",
  DATABASE_URL: "postgresql://localhost/akonta",
};

describe("loadConfig", () => {
  it("applies defaults", () => {
    const config = loadConfig(base);
    expect(config.port).toBe(4000);
    expect(config.webOrigin).toBe("http://localhost:3000");
    expect(config.serviceTokenKey).toHaveLength(32);
  });

  it("reads overrides and trims a trailing slash from the web origin", () => {
    const config = loadConfig({ ...base, PORT: "8080", WEB_ORIGIN: "https://app.akonta.dev/" });
    expect(config).toMatchObject({ port: 8080, webOrigin: "https://app.akonta.dev" });
  });

  it("lists every missing variable at once", () => {
    expect(() => loadConfig({})).toThrow(/AUTH_SECRET[\s\S]*DATABASE_URL/);
  });

  it("rejects a port that is not a port", () => {
    expect(() => loadConfig({ ...base, PORT: "99999" })).toThrow(/PORT/);
  });
});
