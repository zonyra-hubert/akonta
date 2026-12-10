import { PaymentStatus, type PrismaClient } from "@akonta/db";

export interface NewPendingPayment {
  readonly businessId: string;
  readonly reference: string;
  readonly amountPesewas: number;
  readonly currency: string;
  /** Lower-cased. */
  readonly payerEmail: string;
  readonly checkoutUrl: string;
}

export interface StoredPayment extends NewPendingPayment {
  readonly id: string;
  readonly status: PaymentStatus;
  readonly createdAt: Date;
}

/** Persistence for payments. A port, so the service can be tested without Postgres. */
export interface PaymentStore {
  /** Records a transaction Paystack has initialised and is waiting for the payer to complete. */
  createPending(payment: NewPendingPayment): Promise<StoredPayment>;
}

export class PrismaPaymentStore implements PaymentStore {
  constructor(private readonly db: PrismaClient) {}

  async createPending(payment: NewPendingPayment): Promise<StoredPayment> {
    const row = await this.db.payment.create({
      data: { ...payment, status: PaymentStatus.PENDING },
      select: { id: true, status: true, createdAt: true },
    });
    return { ...payment, ...row };
  }
}

/** Array-backed store for unit tests. */
export class InMemoryPaymentStore implements PaymentStore {
  readonly rows: StoredPayment[] = [];

  async createPending(payment: NewPendingPayment): Promise<StoredPayment> {
    const duplicate = this.rows.some(
      (row) => row.businessId === payment.businessId && row.reference === payment.reference,
    );
    if (duplicate) throw new Error(`Duplicate reference ${payment.reference}`);
    const row: StoredPayment = {
      ...payment,
      id: `pay_${this.rows.length + 1}`,
      status: PaymentStatus.PENDING,
      createdAt: new Date(),
    };
    this.rows.push(row);
    return row;
  }
}
