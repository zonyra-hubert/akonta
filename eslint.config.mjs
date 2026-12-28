// @ts-check
/**
 * One ESLint config for the whole monorepo. Each workspace runs `eslint .` from its own folder
 * (`pnpm lint` runs them all through Turbo) and ESLint finds this file by walking up.
 *
 * TypeScript's own checks (`pnpm typecheck`) already catch type errors, so these rules are the
 * syntactic ones typescript-eslint recommends: no type information is needed, which keeps a
 * lint of the whole repo to a few seconds.
 */
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    // Build output, generated code and dependencies are never linted.
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/.turbo/**",
      "**/coverage/**",
      "**/next-env.d.ts",
      "packages/db/src/generated/**",
      "evals/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.node },
    },
    linterOptions: {
      reportUnusedDisableDirectives: "error",
    },
    rules: {
      // `_`-prefixed names mark a deliberately unused parameter or destructured value.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
      // Type-only imports are erased at build time; marking them keeps ESM output honest.
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      // `declare global { namespace Express { ... } }` is how Express types are augmented.
      "@typescript-eslint/no-namespace": ["error", { allowDeclarations: true }],
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-console": "off",
    },
  },
  {
    // Tests may use non-null assertions and loose fakes to set up a scenario briefly.
    files: ["**/*.test.ts", "**/*.test.tsx", "**/testing/**"],
    rules: {
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
);
