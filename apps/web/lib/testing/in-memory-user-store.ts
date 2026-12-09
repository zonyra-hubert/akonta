import { EmailTakenError, toAppUser, type AppUser, type NewUser, type StoredUser, type UserStore } from "@/lib/auth/users";

/** A {@link UserStore} held in a Map, for unit tests. Mirrors the unique email index. */
export class InMemoryUserStore implements UserStore {
  readonly users = new Map<string, StoredUser>();
  private nextId = 1;

  async findByEmail(email: string): Promise<StoredUser | null> {
    return [...this.users.values()].find((user) => user.email === email) ?? null;
  }

  async findById(id: string): Promise<AppUser | null> {
    const user = this.users.get(id);
    return user ? toAppUser(user) : null;
  }

  async create(user: NewUser): Promise<StoredUser> {
    if (await this.findByEmail(user.email)) throw new EmailTakenError();
    const stored: StoredUser = { id: `user_${this.nextId++}`, businessId: null, ...user };
    this.users.set(stored.id, stored);
    return stored;
  }

  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    const user = this.users.get(id);
    if (!user) throw new Error(`No user ${id}`);
    this.users.set(id, { ...user, passwordHash });
  }

  /** Test helper: link a user to a business, as onboarding would. */
  setBusiness(id: string, businessId: string): void {
    const user = this.users.get(id);
    if (!user) throw new Error(`No user ${id}`);
    this.users.set(id, { ...user, businessId });
  }
}
