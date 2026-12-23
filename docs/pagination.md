# Pagination

List endpoints return results one page at a time. Most list methods in the SDK
return a `PagePromise<T>`, which lets you work with a single page or walk every
item across all pages without tracking page numbers yourself.

The examples assume a `facilpay` client created as shown in the first one.
Functions such as `processBatch()` and `handle()` stand for your own code.

## What a `PagePromise` is

A `PagePromise<T>` is two things at once:

- a `Promise<Page<T>>`: `await` it to get the **first page**;
- an `AsyncIterable<T>`: use `for await` to get **every item** on every page.

It also has a `toArray({ limit })` helper. The first page is requested as soon
as you call the list method, whether or not you `await` it.

A `Page<T>` looks like this:

| Field        | Type                       | Meaning                                         |
| ------------ | -------------------------- | ----------------------------------------------- |
| `data`       | `T[]`                      | The items on this page                          |
| `total`      | `number`                   | Total number of items across all pages          |
| `page`       | `number`                   | 1-based page number                             |
| `limit`      | `number`                   | Page size                                       |
| `hasMore`    | `boolean`                  | `true` when another page exists                 |
| `nextPage()` | `PagePromise<T> \| null`   | Requests the next page, or `null` on the last   |

## Await one page

```ts
import { FacilPay } from '@facilpay/sdk';

const facilpay = new FacilPay({ apiKey: process.env.FACILPAY_API_KEY! });

const page = await facilpay.disputes.list({ status: 'open', limit: 50 });

console.log(`${page.data.length} of ${page.total} disputes`);
for (const dispute of page.data) {
  console.log(dispute.id);
}
```

`limit` sets the page size. It defaults to `20`. Iteration always starts at
page 1.

## Iterate every item with `for await`

```ts
for await (const dispute of facilpay.disputes.list({ status: 'open' })) {
  console.log(dispute.id);
}
```

The SDK requests the next page only after you have consumed every item on the
current one. Filters you pass (`status`, `from`, `to`, …) are sent with every
page request.

## Move page by page with `nextPage()`

Use `nextPage()` when you want to handle a page at a time, for example to show
"Load more" in a UI or to process items in batches:

```ts
import type { Page, Settlement } from '@facilpay/sdk';

let page: Page<Settlement> | null = await facilpay.settlements.list({ limit: 100 });

while (page) {
  await processBatch(page.data);
  const next = page.nextPage();
  page = next ? await next : null;
}
```

`nextPage()` returns `null` when `hasMore` is `false`. The value it returns is itself a
`PagePromise`, so you can also `for await` from that page onward.

## Collect items with `toArray({ limit })`

`toArray()` walks the pages for you and returns a plain array. Its `limit` is
**required**: it caps the number of items collected, so a large collection
cannot fill memory by accident.

```ts
const recent = await facilpay.recurringPayments
  .list({ status: 'active' })
  .toArray({ limit: 500 });
```

This `limit` is the most items returned in total, not the page size. To set
the page size, pass `limit` to the list method itself.

## Which methods paginate

### Auto-paginating (`PagePromise<T>`)

| Method                              | Filters                                         |
| ----------------------------------- | ----------------------------------------------- |
| `facilpay.disputes.list()`          | `paymentId`, `status`, `limit`                  |
| `facilpay.settlements.list()`       | `status`, `from`, `to`, `currency`, `limit`     |
| `facilpay.recurringPayments.list()` | `customerId`, `status`, `limit`                 |
| `facilpay.paymentLinks.list()`      | `limit`, `sortBy`, `sortOrder`                  |

### One page only

These return a single page envelope. Change `page` (or `offset`) yourself to
get more.

| Method                                 | Returns                                    |
| -------------------------------------- | ------------------------------------------ |
| `facilpay.payments.list()`             | One page of payments; pass `page`, `limit` |
| `facilpay.webhooks.listDeliveries(id)` | `{ data, total, page, limit }`             |

Don't use `for await` on `webhooks.listDeliveries()`; it does not fetch further pages.

### Plain arrays (no pagination)

These return every result in one response:

- `facilpay.apiKeys.list()`
- `facilpay.webhooks.list()`
- `facilpay.currencies.list()`
- `facilpay.stellar.balances()`, `facilpay.stellar.assets()`, `facilpay.stellar.transactions()`

## Stopping early

Leave a `for await` loop with `break` or `return` and no further pages are
requested:

```ts
for await (const dispute of facilpay.disputes.list()) {
  if (dispute.id === lastSeenId) break;
  await handle(dispute);
}
```

`toArray({ limit })` stops in the same way once it has `limit` items. With
`nextPage()`, just stop calling it.

## Rate limits on long lists

Each page is a separate request and counts towards your rate limit. Walking a
long list can therefore get `429 Too Many Requests` part-way through.

- The SDK retries `429` and `5xx` responses (and network errors) up to
  `maxRetries` times, `2` by default. It honours the `Retry-After` header and
  otherwise backs off exponentially. Raise the limit for big exports:

  ```ts
  const facilpay = new FacilPay({ apiKey: process.env.FACILPAY_API_KEY!, maxRetries: 5 });
  ```

- Use the largest page size the endpoint accepts so you make fewer requests.
- Filter on the server (`status`, `from`, `to`, …) rather than fetching
  everything and filtering in your code.
- For background jobs, pause between pages with `nextPage()` if you share the
  key with latency-sensitive traffic.

## Errors part-way through

If a page request fails after retries, the error is thrown at the point where
that page was needed:

- `await facilpay.disputes.list()` rejects if the first page fails.
- `for await` throws from the loop when a later page fails. Items from earlier
  pages have already been given to your loop body.
- `toArray()` rejects and the items it had collected are lost.
- `await page.nextPage()` rejects for that page only. The `page` you already
  have is still valid, so you can retry `page.nextPage()`.

Errors are the usual SDK errors: `FacilPayAPIError` (with `status`, for
example `429`) or `FacilPayConnectionError`. See [errors.md](errors.md).

To resume after a failure, keep the last page you processed and call
`nextPage()` on it again instead of starting over:

```ts
import { FacilPayAPIError, type Page, type Dispute } from '@facilpay/sdk';

async function fetchNext(page: Page<Dispute>): Promise<Page<Dispute> | null> {
  for (let attempt = 1; ; attempt++) {
    try {
      const next = page.nextPage();
      return next ? await next : null;
    } catch (err) {
      if (err instanceof FacilPayAPIError && err.status === 429 && attempt < 3) {
        await new Promise((r) => setTimeout(r, 10_000));
        continue; // ask for the same next page again
      }
      throw err;
    }
  }
}

let page: Page<Dispute> | null = await facilpay.disputes.list({ limit: 100 });

while (page) {
  await processBatch(page.data);
  page = await fetchNext(page);
}
```

The list can change while you page through it. Items created or deleted
between page requests may be skipped or seen twice, so make your processing
idempotent (for example, key it on the item `id`).
