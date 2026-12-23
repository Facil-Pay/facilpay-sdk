import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { FacilPay } from '../src/client';

/**
 * Checks every REST resource method against `docs/openapi.yaml`.
 *
 * Each method is called with a mocked `fetch`; the HTTP method and path of
 * the request it sends must match an operation in the spec. Spec operations
 * that no SDK method calls are listed explicitly below, so a new gap (or a
 * newly covered operation) shows up as a test failure.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SPEC_PATH = resolve(__dirname, '../docs/openapi.yaml');

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

interface SpecOperation {
  method: string;
  path: string;
  operationId: string;
  pattern: RegExp;
  paramCount: number;
}

/**
 * Reads the operations under the top-level `paths:` key. The spec has a
 * fixed layout (paths at two spaces, methods at four, `operationId` at six),
 * so a line scanner is enough and avoids a YAML dependency.
 */
function loadSpecOperations(): SpecOperation[] {
  const lines = readFileSync(SPEC_PATH, 'utf8').split(/\r?\n/);
  const operations: SpecOperation[] = [];
  let inPaths = false;
  let currentPath: string | null = null;
  let currentMethod: string | null = null;

  for (const line of lines) {
    if (/^\S/.test(line)) {
      inPaths = line.startsWith('paths:');
      currentPath = null;
      currentMethod = null;
      continue;
    }
    if (!inPaths) continue;

    const pathMatch = /^ {2}(\/\S*):\s*$/.exec(line);
    if (pathMatch) {
      currentPath = pathMatch[1]!;
      currentMethod = null;
      continue;
    }

    const methodMatch = /^ {4}([a-z]+):\s*$/.exec(line);
    if (methodMatch) {
      const method = methodMatch[1]!;
      currentMethod = (HTTP_METHODS as readonly string[]).includes(method) ? method : null;
      continue;
    }

    const opMatch = /^ {6}operationId:\s*(\S+)\s*$/.exec(line);
    if (opMatch && currentPath && currentMethod) {
      const path = currentPath;
      const params = path.match(/\{[^}]+\}/g) ?? [];
      const source = path
        .split(/\{[^}]+\}/)
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('[^/]+');
      operations.push({
        method: currentMethod.toUpperCase(),
        path,
        operationId: opMatch[1]!,
        pattern: new RegExp(`^${source}$`),
        paramCount: params.length,
      });
    }
  }

  return operations;
}

/** Finds the spec operation for a request, preferring literal segments over `{params}`. */
function findOperation(
  operations: SpecOperation[],
  method: string,
  path: string,
): SpecOperation | undefined {
  return operations
    .filter((op) => op.method === method && op.pattern.test(path))
    .sort((a, b) => a.paramCount - b.paramCount)[0];
}

type ResourceCall = (client: FacilPay) => unknown;

/** Every resource method that sends an HTTP request. */
const RESOURCE_CALLS: Record<string, ResourceCall> = {
  'payments.create': (c) => c.payments.create({ amount: 10, currency: 'USD' }),
  'payments.retrieve': (c) => c.payments.retrieve('pay_1'),
  'payments.list': (c) => c.payments.list({ limit: 10 }),
  'payments.cancel': (c) => c.payments.cancel('pay_1'),
  'payments.refund': (c) => c.payments.refund('pay_1', { amount: 5 }),
  'payments.export': (c) => c.payments.export(),
  'payments.timeline': (c) => c.payments.timeline('pay_1'),
  'payments.invoice': (c) => c.payments.invoice('pay_1'),
  'payments.publicInvoice': (c) => c.payments.publicInvoice('inv_tok_1'),
  'payments.createBulk': (c) => c.payments.createBulk([{ amount: 10, currency: 'USD' }]),
  'payments.getQrCode': (c) => c.payments.getQrCode('pay_1'),

  'paymentLinks.create': (c) => c.paymentLinks.create({ amount: 10, currency: 'USD' }),
  'paymentLinks.list': (c) => c.paymentLinks.list(),
  'paymentLinks.retrieve': (c) => c.paymentLinks.retrieve('plk_tok_1'),
  'paymentLinks.update': (c) => c.paymentLinks.update('plk_tok_1', { description: 'x' }),
  'paymentLinks.deactivate': (c) => c.paymentLinks.deactivate('plk_tok_1'),
  'paymentLinks.redeem': (c) => c.paymentLinks.redeem('plk_tok_1'),
  'paymentLinks.getQrCode': (c) => c.paymentLinks.getQrCode('plk_tok_1'),

  'currencies.list': (c) => c.currencies.list(),

  'disputes.create': (c) => c.disputes.create('pay_1', { reason: 'fraud' }),
  'disputes.list': (c) => c.disputes.list(),
  'disputes.retrieve': (c) => c.disputes.retrieve('dsp_1'),
  'disputes.update': (c) => c.disputes.update('dsp_1', { metadata: {} }),
  'disputes.uploadEvidence': (c) =>
    c.disputes.uploadEvidence('dsp_1', new Blob(['x']), { filename: 'receipt.pdf' }),

  'fees.retrieve': (c) => c.fees.retrieve(),
  'fees.calculate': (c) => c.fees.calculate({ amount: '10.00', currency: 'USD' }),

  'recurringPayments.create': (c) =>
    c.recurringPayments.create({
      customerId: 'cus_1',
      amount: 10,
      currency: 'USD',
      interval: 'monthly',
    }),
  'recurringPayments.list': (c) => c.recurringPayments.list(),
  'recurringPayments.retrieve': (c) => c.recurringPayments.retrieve('rp_1'),
  'recurringPayments.update': (c) => c.recurringPayments.update('rp_1', { amount: 12 }),
  'recurringPayments.pause': (c) => c.recurringPayments.pause('rp_1'),
  'recurringPayments.resume': (c) => c.recurringPayments.resume('rp_1'),
  'recurringPayments.cancel': (c) => c.recurringPayments.cancel('rp_1'),

  'settlements.list': (c) => c.settlements.list(),
  'settlements.retrieve': (c) => c.settlements.retrieve('stl_1'),

  'webhooks.create': (c) =>
    c.webhooks.create({ url: 'https://example.com/hook', events: ['payment.created'] }),
  'webhooks.list': (c) => c.webhooks.list(),
  'webhooks.retrieve': (c) => c.webhooks.retrieve('wh_1'),
  'webhooks.listDeliveries': (c) => c.webhooks.listDeliveries('wh_1'),
  'webhooks.retryFailedDeliveries': (c) => c.webhooks.retryFailedDeliveries('wh_1'),
  'webhooks.update': (c) => c.webhooks.update('wh_1', { isActive: false }),
  'webhooks.delete': (c) => c.webhooks.delete('wh_1'),

  'apiKeys.create': (c) => c.apiKeys.create({ name: 'ci', environment: 'test' }),
  'apiKeys.list': (c) => c.apiKeys.list(),
  'apiKeys.retrieve': (c) => c.apiKeys.retrieve('key_1'),
  'apiKeys.update': (c) => c.apiKeys.update('key_1', { name: 'renamed' }),
  'apiKeys.revoke': (c) => c.apiKeys.revoke('key_1'),
  'apiKeys.rotate': (c) => c.apiKeys.rotate('key_1'),
  'apiKeys.usage': (c) => c.apiKeys.usage('key_1'),

  'stellar.balances': (c) => c.stellar.balances(),
  'stellar.assets': (c) => c.stellar.assets(),
  'stellar.addTrustline': (c) => c.stellar.addTrustline({ assetCode: 'USDC', issuer: 'GISSUER' }),
  'stellar.removeTrustline': (c) =>
    c.stellar.removeTrustline({ assetCode: 'USDC', issuer: 'GISSUER' }),
  'stellar.transactions': (c) => c.stellar.transactions(),
  'stellar.signTransaction': (c) => c.stellar.signTransaction('tx_1', { signature: 'sig' }),
  'stellar.mode': (c) => c.stellar.mode(),
  'stellar.fundTestnet': (c) => c.stellar.fundTestnet({ address: 'GADDRESS' }),
};

/**
 * SDK methods whose endpoint is not in the spec yet. Each entry is a known
 * gap: once the spec (or the SDK) is fixed the test fails until the entry is
 * removed, so this list can only shrink.
 */
const KNOWN_SDK_ONLY: Record<string, string> = {
  'currencies.list': 'GET /v1/currencies exists in facilpay-api but is missing from the spec',
  'fees.retrieve': 'GET /v1/merchants/me/fees is not in the spec',
  'fees.calculate': 'POST /v1/merchants/me/fees/calculate is not in the spec',
  'settlements.list': 'GET /v1/settlements exists in facilpay-api but is missing from the spec',
  'settlements.retrieve': 'GET /v1/settlements/{id} is not in the spec',
  'webhooks.retryFailedDeliveries':
    'POST /v1/webhooks/{id}/deliveries/retry is not in the spec (it has POST /v1/webhooks/deliveries/{deliveryId}/retry)',
};

/** Spec operations that no SDK method calls yet. */
const UNCOVERED_SPEC_OPERATIONS = [
  'POST /v1/webhooks/deliveries/{deliveryId}/retry',
  'POST /v1/webhooks/{webhookId}/rotate-secret',
  'POST /v1/webhooks/{webhookId}/test',
];

const ENVELOPE = { data: [], total: 0, page: 1, limit: 20, offset: 0 };

interface CapturedRequest {
  method: string;
  path: string;
}

async function capture(call: ResourceCall): Promise<{ request?: CapturedRequest; error?: unknown }> {
  const fetch = vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit): Promise<Response> =>
      new Response(JSON.stringify(ENVELOPE), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
  const client = new FacilPay({
    apiKey: 'fp_test_123',
    fetch: fetch as unknown as typeof globalThis.fetch,
  });

  let error: unknown;
  try {
    await call(client);
  } catch (err) {
    error = err;
  }

  const first = fetch.mock.calls[0];
  if (!first) return { error };

  const [url, init] = first;
  const href = url instanceof Request ? url.url : String(url);
  const method = (init?.method ?? (url instanceof Request ? url.method : 'GET')).toUpperCase();
  return { request: { method, path: new URL(href).pathname } };
}

describe('resource methods match docs/openapi.yaml', () => {
  const operations = loadSpecOperations();

  it('parses the spec', () => {
    expect(operations.length).toBeGreaterThan(0);
  });

  it('lists only real methods as known gaps', () => {
    for (const name of Object.keys(KNOWN_SDK_ONLY)) {
      expect(RESOURCE_CALLS, `${name} in KNOWN_SDK_ONLY is not a resource call`).toHaveProperty([
        name,
      ]);
    }
  });

  const covered = new Set<string>();

  for (const [name, call] of Object.entries(RESOURCE_CALLS)) {
    it(`${name} calls an operation in the spec`, async () => {
      const { request, error } = await capture(call);
      expect(request, `${name} sent no request (error: ${String(error)})`).toBeDefined();

      const { method, path } = request!;
      const operation = findOperation(operations, method, path);

      if (name in KNOWN_SDK_ONLY) {
        expect(
          operation,
          `${name} now matches ${operation?.operationId}; remove it from KNOWN_SDK_ONLY`,
        ).toBeUndefined();
        return;
      }

      expect(
        operation,
        `${name} sends ${method} ${path}, which matches no operation in docs/openapi.yaml`,
      ).toBeDefined();
      covered.add(`${operation!.method} ${operation!.path}`);
    });
  }

  it('lists every spec operation the SDK does not cover', () => {
    const uncovered = operations
      .map((op) => `${op.method} ${op.path}`)
      .filter((key) => !covered.has(key))
      .sort();
    expect(uncovered).toEqual([...UNCOVERED_SPEC_OPERATIONS].sort());
  });
});
