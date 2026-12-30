import { describe, expect, it } from "vitest";
import {
  dockerfileStage,
  dockerfileStages,
  envExampleValue,
  envExampleVariables,
  interpolatedVariables,
  loadCompose,
  readRepoFile,
} from "./repo.js";

const compose = loadCompose();
const services = compose.services;
const service = (name: string) => {
  const found = services[name];
  if (!found) throw new Error(`compose.yaml has no ${name} service`);
  return found;
};

const INFRA = ["postgres", "redis"];
const APP = ["migrate", "api", "worker", "web"];

describe("compose.yaml", () => {
  it("starts only PostgreSQL and Redis by default, and the apps under the app profile", () => {
    expect(Object.keys(services).sort()).toEqual([...INFRA, ...APP].sort());
    for (const name of INFRA) expect(service(name).profiles, name).toBeUndefined();
    for (const name of APP) expect(service(name).profiles, name).toEqual(["app"]);
  });

  it("publishes every port on loopback only, on a port .env can change", () => {
    const published = Object.entries(services).flatMap(([name, { ports = [] }]) =>
      ports.map((port) => ({ name, port })),
    );
    expect(published.map(({ name }) => name).sort()).toEqual(["api", "postgres", "redis", "web"]);
    for (const { name, port } of published) {
      expect(port, name).toMatch(/^127\.0\.0\.1:\$\{[A-Z]+_PORT:-\d+\}:\d+$/);
    }
  });

  it("publishes PostgreSQL and Redis where .env.example's URLs expect them", () => {
    expect(service("postgres").ports).toEqual(["127.0.0.1:${POSTGRES_PORT:-5432}:5432"]);
    expect(service("redis").ports).toEqual(["127.0.0.1:${REDIS_PORT:-6379}:6379"]);
    expect(envExampleValue("DATABASE_URL")).toBe("postgresql://akonta:akonta@localhost:5432/akonta?schema=public");
    expect(envExampleValue("REDIS_URL")).toBe("redis://localhost:6379");
  });

  it("points every app container at the compose database with the postgres service's credentials", () => {
    const { POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB } = service("postgres").environment ?? {};
    const expected = `postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}?schema=public`;
    for (const name of APP) expect(service(name).environment?.DATABASE_URL, name).toBe(expected);
    for (const name of ["api", "worker"]) expect(service(name).environment?.REDIS_URL, name).toBe("redis://redis:6379");
  });

  it("passes secrets only from the environment, never as literals", () => {
    const secrets = ["AUTH_SECRET", "PAYSTACK_KEY_ENCRYPTION_KEY", "ANTHROPIC_API_KEY"];
    for (const [name, { environment = {} }] of Object.entries(services)) {
      for (const secret of secrets) {
        if (secret in environment) expect(environment[secret], `${name}.${secret}`).toBe(`\${${secret}:-}`);
      }
    }
    expect(service("api").environment).toHaveProperty("AUTH_SECRET");
    expect(service("api").environment).toHaveProperty("PAYSTACK_KEY_ENCRYPTION_KEY");
    expect(service("web").environment).toHaveProperty("AUTH_SECRET");
  });

  it("never makes a variable required, so the database and Redis start without any .env", () => {
    // `${FOO:?}` fails every `docker compose` command, even ones that start no app containers.
    expect(readRepoFile("compose.yaml")).not.toMatch(/\$\{[A-Z_]+:?\?/);
  });

  it("documents every variable it reads in .env.example", () => {
    const documented = envExampleVariables();
    const read = interpolatedVariables(readRepoFile("compose.yaml"));
    // Nested defaults count too: API_PUBLIC_URL's falls back to API_PORT.
    expect(read).toContain("API_PORT");
    expect([...read].filter((name) => !documented.has(name))).toEqual([]);
  });

  it("gives the browser-facing URLs the published ports, and the web server the API's internal one", () => {
    expect(service("web").environment?.AUTH_URL).toBe("http://localhost:${WEB_PORT:-3000}");
    expect(service("web").environment?.API_URL).toBe("http://api:4000");
    expect(service("api").environment?.WEB_ORIGIN).toBe("http://localhost:${WEB_PORT:-3000}");
    expect(service("api").environment?.API_PUBLIC_URL).toBe("${API_PUBLIC_URL:-http://localhost:${API_PORT:-4000}}");
  });

  it("starts the apps in order: migrations once the database is healthy, then the API and worker, then the web app", () => {
    expect(service("migrate").depends_on).toEqual({ postgres: { condition: "service_healthy" } });
    for (const name of ["api", "worker"]) {
      expect(service(name).depends_on, name).toEqual({
        migrate: { condition: "service_completed_successfully" },
        redis: { condition: "service_healthy" },
      });
    }
    expect(service("web").depends_on).toEqual({ api: { condition: "service_healthy" } });
    expect(service("migrate")).toHaveProperty("restart", "no");
  });

  it("health-checks every service another one waits on", () => {
    for (const name of INFRA) expect(service(name).healthcheck?.test, name).toBeDefined();
    // The API's check is the image's own HEALTHCHECK.
    expect(dockerfileStage("api")).toMatch(/^HEALTHCHECK .*\n?.*\/health/m);
    expect(dockerfileStage("web")).toMatch(/^HEALTHCHECK /m);
  });

  it("runs the worker from the API image, without the API's HTTP health check", () => {
    expect(service("worker").build).toEqual(service("api").build);
    expect(service("worker").image).toBe(service("api").image);
    expect(service("worker").command).toEqual(["node", "dist/worker.js"]);
    expect(service("worker").healthcheck).toEqual({ disable: true });
  });

  it("builds every app from a stage of the Dockerfile", () => {
    const stages = dockerfileStages();
    for (const name of APP) {
      const { build } = service(name);
      expect(build?.context, name).toBe(".");
      expect(stages, name).toContain(build?.target);
    }
  });

  it("keeps the database and the queue in named volumes", () => {
    expect(Object.keys(compose.volumes ?? {}).sort()).toEqual(["postgres-data", "redis-data"]);
  });
});

describe("the Postgres init script", () => {
  const sql = readRepoFile("docker/postgres/init-databases.sql");
  const databaseName = (url: string | undefined) => (url ? new URL(url).pathname.slice(1) : undefined);

  it("creates the databases the integration and end-to-end tests use by default", () => {
    for (const variable of ["TEST_DATABASE_URL", "E2E_DATABASE_URL"]) {
      const name = databaseName(envExampleValue(variable));
      expect(name, variable).toMatch(/^akonta_(test|e2e)$/);
      expect(sql).toContain(`CREATE DATABASE ${name} OWNER akonta;`);
    }
  });

  it("is mounted where the postgres image runs it on first start", () => {
    expect(service("postgres")).toHaveProperty(
      "volumes",
      expect.arrayContaining(["./docker/postgres/init-databases.sql:/docker-entrypoint-initdb.d/10-databases.sql:ro"]),
    );
  });
});
