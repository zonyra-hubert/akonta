/**
 * Password length rules, kept free of imports so client components can show them
 * without pulling Zod into the browser bundle.
 */
export const PASSWORD_MIN_LENGTH = 8;
/** Longer passwords are rejected before hashing, to bound the work per request. */
export const PASSWORD_MAX_LENGTH = 128;
