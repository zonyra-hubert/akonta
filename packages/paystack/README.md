# @akonta/paystack

A small, typed client (and webhook helpers) for the parts of the [Paystack API](https://paystack.com/docs/api/) Akonta uses. No SDK dependency: `fetch` plus Zod.

```ts
import { createPaystackClient, isPaystackError } from "@akonta/paystack";

const paystack = createPaystackClient({ secretKey: "sk_test_…" });

const checkout = await paystack.initializeTransaction({
  email: "ama@example.com",
  amountPesewas: 2_500, // GHS 25.00; Paystack takes the currency's subunit
  reference: "akt-mj3k2c1x-9f2c4e7a1b3d5f60a8c2",
  callbackUrl: "http://localhost:3000/dashboard",
});
// checkout.authorizationUrl -> send the payer here
```

- **Input is validated before any request**: whole positive pesewas that fit a Postgres `INTEGER`, a real email, GHS only, and a reference Paystack accepts (letters, digits, `-`, `.`, `=`; never `_`).
- **Responses are parsed** against Paystack's `{ status, message, data }` envelope; anything else is an `INVALID_RESPONSE`.
- **Errors have stable codes** (`PaystackError.code`): `AUTHENTICATION_FAILED` (401), `REQUEST_REJECTED` (other 4xx), `UNAVAILABLE` (5xx, 429, network, timeout; `retryable` is true), `INVALID_RESPONSE`, `INVALID_REQUEST`, `TOO_MANY_PAGES`.
- `parsePaystackKey` tells secret from public and test from live by prefix, so live keys can be refused without a network call.
- Pass `fetch` and `baseUrl` to test without touching Paystack.

## Settlements

```ts
import { collectPages } from "@akonta/paystack";

const settlements = await collectPages((page) =>
  paystack.listSettlements({ from: new Date("2026-12-01"), to: new Date("2026-12-14T23:59:59.999Z"), page }),
);
for (const settlement of settlements) {
  const transactions = await collectPages((page) => paystack.listSettlementTransactions(settlement.id, { page }));
}
```

- `listSettlements` and `listSettlementTransactions` return one page (`{ items, page, pageCount }`, up to 100 rows). Amounts stay in pesewas: a settlement's `netPesewas` is what reached the bank, with `feesPesewas` and `grossPesewas` `null` when Paystack omits them; a transaction's missing fee reads as `0`.
- `collectPages` walks page 1 to the last and returns every item. Past `maxPages` (default 50) it throws `TOO_MANY_PAGES` rather than return part of the list; an `AbortSignal` can stop it between pages.

## Webhooks

```ts
import {
  PAYSTACK_SIGNATURE_HEADER,
  parseWebhookEvent,
  verifyWebhookSignature,
  webhookIdempotencyKey,
} from "@akonta/paystack";

// rawBody: the request bytes exactly as received (express.raw(), not express.json()).
if (!verifyWebhookSignature(rawBody, req.get(PAYSTACK_SIGNATURE_HEADER), secretKey)) {
  return res.status(401).end();
}
const parsed = parseWebhookEvent(rawBody);
if (!parsed.ok) return res.status(400).end();
const key = webhookIdempotencyKey(parsed.event, rawBody); // e.g. "charge.success:id:4099260516"
```

- `verifyWebhookSignature` checks the hex HMAC-SHA512 of the raw body in constant time, and rejects missing or malformed headers outright. Verify the bytes, never a re-serialised object: `JSON.stringify` will not reproduce Paystack's formatting.
- `parseWebhookEvent` validates only the shared `{ event, data }` envelope (event name, `data.id`, `data.reference`, `data.domain`); every other field passes through.
- `webhookIdempotencyKey` is identical for every retry of an event: event type plus Paystack's object id, else the reference, else a SHA-256 of the body.
- `metadataBusinessId` reads the `akonta_business_id` we attach at initialise time, for cross-checking the tenant.

### Reading a paid transaction

```ts
import { parseChargeSuccess } from "@akonta/paystack";

const result = parseChargeSuccess(JSON.parse(rawBody)); // after the signature checks out
if (result.ok) {
  const { reference, amountPesewas, feesPesewas, paidAt } = result.charge;
}
```

`parseChargeSuccess` accepts only `charge.success` events whose `data.status` is `"success"`, and checks just what bookkeeping needs: a whole, positive `amount` and non-negative `fees` (both already in pesewas for GHS, never converted), an ISO 4217 `currency`, and a readable `paid_at`. A missing fee reads as `0`; the payer's email is lower-cased. Problems come back as `{ ok: false, reason }` naming the field, so the caller can record why an event was not booked.
