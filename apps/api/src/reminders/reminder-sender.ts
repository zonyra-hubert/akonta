import { formatGhs } from "@akonta/ledger";

/** Everything a payment reminder says, ready for any delivery channel. */
export interface PaymentReminder {
  /** The customer's email address. */
  readonly to: string;
  readonly customerName: string;
  /** Who the reminder is from. */
  readonly businessName: string;
  readonly invoiceNumber: string;
  /** What is still owed, in pesewas. */
  readonly amountDuePesewas: number;
  /** A calendar date ("2026-12-31"), or null. */
  readonly dueDate: string | null;
  /** The Paystack checkout to pay with, or null when none could be made. */
  readonly paymentUrl: string | null;
}

/**
 * Delivers payment reminders. A port: the log sender below is what runs until an email provider
 * is plugged in, and tests use a fake.
 */
export interface ReminderSender {
  /** @throws if the reminder could not be handed over for delivery. */
  send(reminder: PaymentReminder): Promise<void>;
}

export interface RenderedReminder {
  readonly subject: string;
  readonly text: string;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The reminder as plain-text email: short, polite, and with the link to pay on its own line. */
export function renderReminder(reminder: PaymentReminder): RenderedReminder {
  const amount = formatGhs(reminder.amountDuePesewas);
  const due = reminder.dueDate ? `, due on ${longDate(reminder.dueDate)}` : "";
  const pay = reminder.paymentUrl
    ? ["You can pay securely by card or mobile money here:", reminder.paymentUrl]
    : [`Please get in touch with ${reminder.businessName} to arrange payment.`];
  return {
    subject: `Reminder: ${reminder.invoiceNumber} from ${reminder.businessName}, ${amount} due`,
    text: [
      `Dear ${reminder.customerName},`,
      "",
      `This is a friendly reminder that ${amount} is still outstanding on invoice ${reminder.invoiceNumber}${due}.`,
      "",
      ...pay,
      "",
      "If you have already paid, thank you, and please ignore this message.",
      "",
      reminder.businessName,
    ].join("\n"),
  };
}

/** "2026-12-31" as "31 December 2026". */
function longDate(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}

/** Hides most of an address for logs: "kofi@example.com" becomes "k***@example.com". */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  return at <= 0 ? "***" : `${email[0]}***${email.slice(at)}`;
}

/**
 * Writes each reminder to the log instead of emailing it, so the approval flow works end to end
 * in development. It records that a reminder went out, never the customer's full address.
 */
export function createLogReminderSender(log: (line: string) => void = console.info): ReminderSender {
  return {
    async send(reminder) {
      const { subject } = renderReminder(reminder);
      log(`Reminder (not emailed: no email provider configured) to ${maskEmail(reminder.to)}: ${subject}`);
    },
  };
}
