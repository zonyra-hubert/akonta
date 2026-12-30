# One multi-stage build for every Akonta image, from the repo root (the workspace packages
# are shared, so they are installed and built once):
#
#   docker build --target api .       the API; the worker is the same image (see compose.yaml)
#   docker build --target web .       the Next.js dashboard, as a standalone server
#   docker build --target migrate .   applies the Prisma migrations, then exits
#
# compose.yaml builds all three. Nothing secret is baked in: every image reads its
# configuration from the environment at run time.

ARG NODE_VERSION=22

# ---------------------------------------------------------------------------------------
# base: the Debian slim Node runtime every image starts from. Debian rather than Alpine
# because Prisma's engines and Next.js's native image library ship glibc builds first.
FROM node:${NODE_VERSION}-bookworm-slim AS base
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# ---------------------------------------------------------------------------------------
# build: installs the whole workspace from the lockfile and builds the apps.
FROM base AS build
# OpenSSL lets Prisma pick the right engine when `prisma generate` runs in the build.
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    TURBO_TELEMETRY_DISABLED=1 \
    # The dev dependencies (TypeScript, Prisma CLI, Turbo) are needed to build.
    NODE_ENV=development

# pnpm itself, at the version package.json's packageManager pins.
COPY package.json ./
RUN corepack enable pnpm && corepack install

# Download every package in the lockfile before copying the source, so this layer (and the
# store cache) is reused until the lockfile changes, however often the code does.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=akonta-pnpm-store,target=/pnpm/store \
    pnpm fetch --frozen-lockfile

COPY . .
RUN --mount=type=cache,id=akonta-pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline

# The API (with every package it uses) and the web app as a standalone server.
RUN NEXT_OUTPUT=standalone pnpm turbo run build --filter=@akonta/api --filter=@akonta/web

# ---------------------------------------------------------------------------------------
# api-bundle: the API with only its production dependencies. `pnpm deploy` copies the
# workspace packages it uses (their built dist/) into a plain node_modules, so the runtime
# image needs neither pnpm nor the rest of the monorepo.
FROM build AS api-bundle
RUN --mount=type=cache,id=akonta-pnpm-store,target=/pnpm/store \
    pnpm --filter @akonta/api deploy --legacy --prod /out/api

# ---------------------------------------------------------------------------------------
# api: the Express API (`node dist/index.js`). compose.yaml runs the posting and
# reconciliation worker from this image too, with `node dist/worker.js`.
FROM base AS api
COPY --from=api-bundle --chown=node:node /out/api /app
USER node
EXPOSE 4000
# /health answers 503 until PostgreSQL does, so this also reports a lost database.
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=5 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/index.js"]

# ---------------------------------------------------------------------------------------
# migrate-bundle: @akonta/db with its dev dependencies, since applying migrations takes the
# Prisma CLI (and the dotenv its config loads).
FROM build AS migrate-bundle
RUN --mount=type=cache,id=akonta-pnpm-store,target=/pnpm/store \
    pnpm --filter @akonta/db deploy --legacy /out/db

# ---------------------------------------------------------------------------------------
# migrate: applies every pending migration to DATABASE_URL with `prisma migrate deploy`,
# then exits. Safe to run on every start: applied migrations are skipped, and Prisma takes
# an advisory lock so two copies never migrate at once.
FROM base AS migrate
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=migrate-bundle --chown=node:node /out/db /app
USER node
# Fetch the schema engine now, so the container needs no network to start.
RUN node_modules/.bin/prisma --version
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

# ---------------------------------------------------------------------------------------
# web: the dashboard as Next.js's standalone server (see apps/web/next.config.ts). It holds
# server.js and only the node_modules the app was traced to use; the static assets are not
# traced, so they are copied beside it.
FROM base AS web
ENV HOSTNAME=0.0.0.0 \
    PORT=3000
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=5 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/sign-in').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/web/server.js"]
