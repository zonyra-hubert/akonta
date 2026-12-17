import { Prisma, type PrismaClient } from "@akonta/db";

export interface NewCustomer {
  readonly businessId: string;
  readonly name: string;
  /** Lower-cased. */
  readonly email: string | null;
  readonly phone: string | null;
}

export interface StoredCustomer extends NewCustomer {
  readonly id: string;
  readonly createdAt: Date;
}

/** The business already has a customer with this email. */
export class CustomerEmailTakenError extends Error {
  constructor(readonly email: string) {
    super("You already have a customer with this email address.");
    this.name = "CustomerEmailTakenError";
  }
}

/** Persistence for customers. A port, so the service can be tested without Postgres. */
export interface CustomerStore {
  /** @throws CustomerEmailTakenError when the business already has this email on file. */
  create(customer: NewCustomer): Promise<StoredCustomer>;
}

export class PrismaCustomerStore implements CustomerStore {
  constructor(private readonly db: PrismaClient) {}

  async create(customer: NewCustomer): Promise<StoredCustomer> {
    try {
      const row = await this.db.customer.create({ data: customer, select: { id: true, createdAt: true } });
      return { ...customer, ...row };
    } catch (error) {
      // Left to the unique index rather than checked first, so two requests cannot both pass.
      if (customer.email && isUniqueViolation(error)) throw new CustomerEmailTakenError(customer.email);
      throw error;
    }
  }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/** Array-backed store for unit tests. */
export class InMemoryCustomerStore implements CustomerStore {
  readonly rows: StoredCustomer[] = [];

  async create(customer: NewCustomer): Promise<StoredCustomer> {
    const taken = this.rows.some(
      (row) => row.businessId === customer.businessId && row.email !== null && row.email === customer.email,
    );
    if (taken && customer.email) throw new CustomerEmailTakenError(customer.email);
    const row: StoredCustomer = { ...customer, id: `cus_${this.rows.length + 1}`, createdAt: new Date() };
    this.rows.push(row);
    return row;
  }
}
