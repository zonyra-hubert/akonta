import { Prisma, type PrismaClient } from "@akonta/db";
import { EmailTakenError, toAppUser, type AppUser, type NewUser, type StoredUser, type UserStore } from "./users";

const storedUserSelect = {
  id: true,
  email: true,
  name: true,
  businessId: true,
  passwordHash: true,
} as const satisfies Prisma.UserSelect;

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/** {@link UserStore} backed by the users table. */
export class PrismaUserStore implements UserStore {
  constructor(private readonly db: PrismaClient) {}

  findByEmail(email: string): Promise<StoredUser | null> {
    return this.db.user.findUnique({ where: { email }, select: storedUserSelect });
  }

  async findById(id: string): Promise<AppUser | null> {
    const user = await this.db.user.findUnique({ where: { id }, select: storedUserSelect });
    return user && toAppUser(user);
  }

  async create(user: NewUser): Promise<StoredUser> {
    try {
      return await this.db.user.create({ data: user, select: storedUserSelect });
    } catch (error) {
      // Two sign-ups for the same email raced past the pre-check; the unique index won.
      if (isUniqueViolation(error)) throw new EmailTakenError();
      throw error;
    }
  }

  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.db.user.update({ where: { id }, data: { passwordHash }, select: { id: true } });
  }
}
