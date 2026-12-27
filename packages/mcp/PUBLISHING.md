# Publishing paystack-mcp

Releases go to npm by hand from a clean `main`. Nothing here runs in CI yet.

## Once

1. Have an npm account with two-factor auth on, and run `npm login`.
2. The package is scoped to `@zonyra-hubert`, which must be your npm username (or an npm organisation you own). If it is not, change `name` in `package.json` and the package name in the READMEs and `examples/`; the tests read the name from `package.json` and fail until everything agrees.

## Every release

1. Bump `version` in `package.json`. It is the only place: the server and `--version` read it from there.
2. Move the changes under a new heading in `CHANGELOG.md` and give it today's date.
3. Commit both on `main` and push.
4. Look at exactly what would be uploaded:

   ```bash
   cd packages/mcp
   pnpm pack            # rebuilds from clean and runs the tests first (prepack)
   tar -tzf zonyra-hubert-paystack-mcp-*.tgz && rm zonyra-hubert-paystack-mcp-*.tgz
   ```

   Expect `package/package.json`, `README.md`, `LICENSE`, `CHANGELOG.md` and `dist/`, nothing else (`src/package.test.ts` checks the same).
5. Publish with pnpm, which swaps the `workspace:` devDependency ranges for real versions:

   ```bash
   pnpm publish         # from packages/mcp; publishConfig makes the scoped package public
   ```

   pnpm refuses to publish from a dirty tree or another branch; fix that rather than passing `--no-git-checks`.
6. Check the release as a user would, then tag it:

   ```bash
   npx -y @zonyra-hubert/paystack-mcp@<version> --version
   git tag paystack-mcp@<version> && git push origin paystack-mcp@<version>
   ```

A published version cannot be changed. If one is broken, publish a fixed patch release and `npm deprecate @zonyra-hubert/paystack-mcp@<bad version> "<why>"`.
