# @akonta/paystack

A small, typed client for the parts of the [Paystack API](https://paystack.com/docs/api/) Akonta uses. No SDK dependency: `fetch` plus Zod.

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
- **Errors have stable codes** (`PaystackError.code`): `AUTHENTICATION_FAILED` (401), `REQUEST_REJECTED` (other 4xx), `UNAVAILABLE` (5xx, 429, network, timeout; `retryable` is true), `INVALID_RESPONSE`, `INVALID_REQUEST`.
- `parsePaystackKey` tells secret from public and test from live by prefix, so live keys can be refused without a network call.
- Pass `fetch` and `baseUrl` to test without touching Paystack.
