import type { PaystackMode, PrismaClient } from "@akonta/db";

/** A connection row as stored: the secret is only ever held sealed. */
export interface StoredConnection {
  readonly businessId: string;
  readonly mode: PaystackMode;
  readonly secretKeyCiphertext: string;
  readonly secretKeyLast4: string;
  readonly publicKey: string | null;
  readonly connectedAt: Date;
  readonly updatedAt: Date;
}

export type ConnectionWrite = Omit<StoredConnection, "connectedAt" | "updatedAt">;

/** Persistence for Paystack connections. A port, so the service can be tested without Postgres. */
export interface ConnectionStore {
  find(businessId: string): Promise<StoredConnection | null>;
  /** Creates the business's connection, or replaces its keys if one exists. */
  upsert(connection: ConnectionWrite): Promise<StoredConnection>;
  /** Removes the connection. Resolves false when there was none. */
  delete(businessId: string): Promise<boolean>;
}

const columns = {
  businessId: true,
  mode: true,
  secretKeyCiphertext: true,
  secretKeyLast4: true,
  publicKey: true,
  connectedAt: true,
  updatedAt: true,
} as const;

export class PrismaConnectionStore implements ConnectionStore {
  constructor(private readonly db: PrismaClient) {}

  find(businessId: string): Promise<StoredConnection | null> {
    return this.db.paystackConnection.findUnique({ where: { businessId }, select: columns });
  }

  upsert(connection: ConnectionWrite): Promise<StoredConnection> {
    const { businessId, ...keys } = connection;
    return this.db.paystackConnection.upsert({
      where: { businessId },
      // Reconnecting with new keys counts as a fresh connection.
      update: { ...keys, connectedAt: new Date() },
      create: connection,
      select: columns,
    });
  }

  async delete(businessId: string): Promise<boolean> {
    const { count } = await this.db.paystackConnection.deleteMany({ where: { businessId } });
    return count > 0;
  }
}

/** Map-backed store for unit tests. */
export class InMemoryConnectionStore implements ConnectionStore {
  readonly rows = new Map<string, StoredConnection>();

  async find(businessId: string): Promise<StoredConnection | null> {
    return this.rows.get(businessId) ?? null;
  }

  async upsert(connection: ConnectionWrite): Promise<StoredConnection> {
    const now = new Date();
    const row: StoredConnection = { ...connection, connectedAt: now, updatedAt: now };
    this.rows.set(connection.businessId, row);
    return row;
  }

  async delete(businessId: string): Promise<boolean> {
    return this.rows.delete(businessId);
  }
}
