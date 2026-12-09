import { hashPassword, needsRehash, verifyPassword } from "./password";
import type { SignInInput, SignUpInput } from "./schemas";

/** A user as the rest of the app sees it: never carries the password hash. */
export interface AppUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  /** Null until onboarding has created the user's business. */
  readonly businessId: string | null;
}

/** A user row including its password hash. Stays inside the auth module. */
export interface StoredUser extends AppUser {
  readonly passwordHash: string;
}

export interface NewUser {
  readonly email: string;
  readonly name: string;
  readonly passwordHash: string;
}

/** Thrown when an email address already belongs to an account. */
export class EmailTakenError extends Error {
  readonly code = "EMAIL_TAKEN";
  constructor() {
    super("An account with this email already exists.");
    this.name = "EmailTakenError";
  }
}

/**
 * Persistence port for users. Emails passed in are already normalised.
 * `create` must throw {@link EmailTakenError} when the email is taken, including when two
 * sign-ups race (the database's unique index is the source of truth).
 */
export interface UserStore {
  findByEmail(email: string): Promise<StoredUser | null>;
  findById(id: string): Promise<AppUser | null>;
  create(user: NewUser): Promise<StoredUser>;
  updatePasswordHash(id: string, passwordHash: string): Promise<void>;
}

/** Strips the password hash before a user leaves the auth module. */
export function toAppUser({ id, email, name, businessId }: AppUser): AppUser {
  return { id, email, name, businessId };
}

/**
 * Registers a new user.
 *
 * @throws {EmailTakenError} if the email is already registered.
 */
export async function registerUser(store: UserStore, input: SignUpInput): Promise<AppUser> {
  // A cheap check first, so the common case fails before spending time on hashing.
  if (await store.findByEmail(input.email)) throw new EmailTakenError();
  const passwordHash = await hashPassword(input.password);
  const user = await store.create({ email: input.email, name: input.name, passwordHash });
  return toAppUser(user);
}

// Verified against when the email is unknown, so a miss costs as much time as a wrong
// password and response times do not reveal which emails have accounts.
let dummyHash: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword("akonta-timing-equaliser");
  return dummyHash;
}

/**
 * Checks an email and password. Returns the user, or null for any failure: unknown
 * email and wrong password are deliberately indistinguishable to the caller.
 *
 * A correct password whose hash uses outdated scrypt parameters is re-hashed on the
 * spot, so raising the cost upgrades users as they sign in.
 */
export async function authenticate(store: UserStore, input: SignInInput): Promise<AppUser | null> {
  const user = await store.findByEmail(input.email);
  if (!user) {
    await verifyPassword(input.password, await getDummyHash());
    return null;
  }
  if (!(await verifyPassword(input.password, user.passwordHash))) return null;

  if (needsRehash(user.passwordHash)) {
    await store.updatePasswordHash(user.id, await hashPassword(input.password));
  }
  return toAppUser(user);
}
