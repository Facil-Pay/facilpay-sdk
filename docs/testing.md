# Testing & Local Development

This guide covers how to work with FacilPay in test mode, run the local
integration stack, mock the SDK in your own test suite, and debug requests.

## Test keys vs. live keys

FacilPay issues two kinds of API keys:

| Prefix     | Mode   | Moves real funds |
| ---------- | ------ | ---------------- |
| `fp_test_` | Test   | No (testnet)     |
| `fp_live_` | Live   | Yes (mainnet)    |

The SDK reads the key prefix only to report which mode you are in:
`client.environment` is `'test'` or `'live'` and `client.isTestMode` is `true`
for a `fp_test_` key. A key with any other prefix is rejected when the client
is constructed.

The prefix does **not** change where requests go. Both key types use the same
`baseUrl`, `https://api.facilpay.io`, unless you pass your own `baseUrl`. The
API decides test or live mode from the key itself.

```ts
import { FacilPay } from '@facilpay/sdk';

const client = new FacilPay({ apiKey: process.env.FACILPAY_API_KEY! });

if (client.isTestMode) {
  console.log('Using a test key');
}
```

Never commit real keys. Keep `fp_test_` keys in `.env.local` and load
`fp_live_` keys from your secret manager in production only.

## Integration stack (Docker Compose)

The repository ships a stack in
[`test/integration/docker-compose.yml`](../test/integration/docker-compose.yml)
that runs facilpay-api and a PostgreSQL database. Use it to exercise the SDK
end-to-end without touching the hosted API. Run these commands from the
repository root.

1. Start the stack and wait until it is healthy:

   ```bash
   docker compose -f test/integration/docker-compose.yml up -d --wait
   ```

   Set `FACILPAY_API_TAG` to use a specific facilpay-api image tag (the default
   is `latest`).

   The stack exposes:

   - API at `http://localhost:4000` (health check at `http://localhost:4000/health`)
   - PostgreSQL at `localhost:5432` (user, password `facilpay`, database `facilpay_test`)

2. Create a test API key. The stack has no seeded keys. Like
   [`test/integration/setup.ts`](../test/integration/setup.ts), register a user
   and then create a `fp_test_` key with the returned token:

   ```bash
   TOKEN=$(curl -s -X POST http://localhost:4000/v1/auth/register \
     -H 'content-type: application/json' \
     -d '{"email":"sdk-it@example.com","password":"integration-test-password"}' \
     | node -pe 'JSON.parse(require("fs").readFileSync(0, "utf8")).token')

   curl -s -X POST http://localhost:4000/v1/api-keys \
     -H 'content-type: application/json' \
     -H "authorization: Bearer $TOKEN" \
     -d '{"name":"sdk-integration","prefix":"fp_test_"}'
   ```

   The `key` field of the second response is your `fp_test_...` key. Use a new
   email address each time you register (`setup.ts` adds a timestamp).

3. Point the SDK at the stack by overriding `baseUrl`:

   ```ts
   import { FacilPay } from '@facilpay/sdk';

   const client = new FacilPay({
     apiKey: process.env.FACILPAY_API_KEY!, // the fp_test_ key from step 2
     baseUrl: 'http://localhost:4000',
   });
   ```

4. Run the SDK's integration suite against it. Without `FACILPAY_API_KEY` the
   suite is skipped, which keeps `npm test` hermetic:

   ```bash
   FACILPAY_API_KEY=fp_test_... FACILPAY_BASE_URL=http://localhost:4000 \
     npx vitest run test/integration
   ```

5. Tear the stack down and drop its volumes between runs:

   ```bash
   docker compose -f test/integration/docker-compose.yml down -v --remove-orphans
   ```

`setup.ts` also exports a Vitest `globalSetup` that does steps 1, 2 and 5 for
you.

## Mocking the SDK in your app tests

### With MSW

Mock the HTTP layer rather than the SDK itself so your tests exercise real
serialization and error handling.

```ts
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';

const server = setupServer(
  http.post('https://api.facilpay.io/v1/payments', () =>
    HttpResponse.json({ id: 'pay_test_123', status: 'PENDING' }),
  ),
);

beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
```

### With a custom `fetch`

The client accepts a `fetch` implementation, which is handy for lightweight
unit tests:

```ts
import { FacilPay } from '@facilpay/sdk';

const client = new FacilPay({
  apiKey: 'fp_test_123',
  fetch: async () =>
    new Response(JSON.stringify({ id: 'pay_test_123' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
});
```

## Testing webhook handlers

Use `generateTestHeader()` to sign a payload with your endpoint secret, then
pass it to your handler the way the API would. Your verification code runs
unchanged.

```ts
import { constructEvent, generateTestHeader } from '@facilpay/sdk';

const secret = 'whsec_test_123';
const payload = JSON.stringify({ type: 'payment.completed', data: { id: 'pay_test_123' } });
const signature = generateTestHeader(payload, secret);

const event = await constructEvent(payload, signature, secret);
```

`generateTestHeader()` needs `node:crypto`, so call it from Node.js tests.

## Debug logging

On Node.js, set `FACILPAY_LOG=debug` to log every request and response to the
console, or pass your own `logger` to the client:

```bash
FACILPAY_LOG=debug node ./my-script.mjs
```

```ts
const client = new FacilPay({ apiKey: process.env.FACILPAY_API_KEY!, logger: console });
```

Sensitive values are redacted before logging:

- Fields whose name contains `authorization`, `x-api-key` or `secret` become `[REDACTED]`
- API keys (`fp_test_…`, `fp_live_…`) and webhook secrets (`whsec_…`) in any string become `[REDACTED]`
- Email addresses become `[REDACTED_EMAIL]`

Never enable debug logging in production; use it only for local development and
CI troubleshooting.
