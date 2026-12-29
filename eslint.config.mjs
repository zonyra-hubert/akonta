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
import nextPlugin from "@next/eslint-plugin-next";
import reactHooks from "eslint-plugin-react-hooks";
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
      "**/playwright-report/**",
      "**/test-results/**",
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
    // The web app: the Rules of Hooks (and React Compiler's checks) plus Next.js's own rules,
    // with the Core Web Vitals ones (images, fonts, links) as errors.
    files: ["apps/web/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks, "@next/next": nextPlugin },
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      ...reactHooks.configs.flat["recommended-latest"].rules,
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs["core-web-vitals"].rules,
      // A Pages Router rule: the app only uses the App Router, so there is no pages/ to check.
      "@next/next/no-html-link-for-pages": "off",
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
