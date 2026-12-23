import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createWebhookHandler, type FastifyReply } from './handler';
import { generateTestHeader } from './verify';
import type { FacilPayEvent, PaymentCompletedEvent, RefundIssuedEvent } from './events';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SECRET = 'whsec_test_handler_secret';

function sign(body: string, secret = SECRET): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

function makeEvent<T extends FacilPayEvent>(partial: T): string {
  return JSON.stringify(partial);
}

const PAYMENT_COMPLETED_BODY = makeEvent<PaymentCompletedEvent>({
  id: 'evt_001',
  type: 'payment.completed',
  timestamp: '2024-01-01T00:00:00.000Z',
  data: {
    id: 'pay_001',
    amount: 19.99,
    currency: 'USD',
    status: 'completed',
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
  },
});

const REFUND_ISSUED_BODY = makeEvent<RefundIssuedEvent>({
  id: 'evt_002',
  type: 'refund.issued',
  timestamp: '2024-01-01T00:00:00.000Z',
  data: {
    id: 'ref_001',
    paymentId: 'pay_001',
    amount: 10,
    currency: 'USD',
    status: 'issued',
    createdAt: '2024-01-01T00:00:00.000Z',
  },
});

// Make node:crypto available in the test environment.
beforeEach(() => {
  vi.stubGlobal('require', createRequire(import.meta.url));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Fetch adapter (createWebhookHandler)
// ---------------------------------------------------------------------------

describe('createWebhookHandler — Fetch adapter', () => {
  it('returns 200 and calls the matching handler', async () => {
    const onCompleted = vi.fn();

    const handler = createWebhookHandler({
      secret: SECRET,
      on: { 'payment.completed': onCompleted },
    });

    const req = new Request('https://example.com/webhooks', {
      method: 'POST',
      body: PAYMENT_COMPLETED_BODY,
      headers: { 'x-facilpay-signature': sign(PAYMENT_COMPLETED_BODY) },
    });

    const res = await handler(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(onCompleted).toHaveBeenCalledOnce();
    const [calledWith] = onCompleted.mock.calls[0] as [PaymentCompletedEvent];
    expect(calledWith.data.id).toBe('pay_001');
  });

  it('calls only the registered handler, skips unregistered types', async () => {
    const onRefund = vi.fn();
    const onCompleted = vi.fn();

    const handler = createWebhookHandler({
      secret: SECRET,
      // only 'refund.issued' is registered
      on: { 'refund.issued': onRefund },
    });

    const req = new Request('https://example.com/webhooks', {
      method: 'POST',
      body: PAYMENT_COMPLETED_BODY,
      headers: { 'x-facilpay-signature': sign(PAYMENT_COMPLETED_BODY) },
    });

    const res = await handler(req);
    expect(res.status).toBe(200);
    expect(onRefund).not.toHaveBeenCalled();
    expect(onCompleted).not.toHaveBeenCalled();
  });

  it('returns 400 when the signature header is missing', async () => {
    const handler = createWebhookHandler({ secret: SECRET, on: {} });

    const req = new Request('https://example.com/webhooks', {
      method: 'POST',
      body: PAYMENT_COMPLETED_BODY,
      // no x-facilpay-signature header
    });

    const res = await handler(req);
    expect(res.status).toBe(400);
  });

  it('returns 400 when the signature is wrong', async () => {
    const handler = createWebhookHandler({ secret: SECRET, on: {} });

    const req = new Request('https://example.com/webhooks', {
      method: 'POST',
      body: PAYMENT_COMPLETED_BODY,
      headers: { 'x-facilpay-signature': sign(PAYMENT_COMPLETED_BODY, 'wrong_secret') },
    });

    const res = await handler(req);
    expect(res.status).toBe(400);
  });

  it('returns 400 when the payload is tampered', async () => {
    const handler = createWebhookHandler({ secret: SECRET, on: {} });
    const originalSig = sign(PAYMENT_COMPLETED_BODY);
    const tampered = PAYMENT_COMPLETED_BODY.replace('pay_001', 'pay_EVIL');

    const req = new Request('https://example.com/webhooks', {
      method: 'POST',
      body: tampered,
      headers: { 'x-facilpay-signature': originalSig },
    });

    const res = await handler(req);
    expect(res.status).toBe(400);
  });

  it('returns 500 when the handler throws', async () => {
    const handler = createWebhookHandler({
      secret: SECRET,
      on: {
        'payment.completed': async () => {
          throw new Error('DB write failed');
        },
      },
    });

    const req = new Request('https://example.com/webhooks', {
      method: 'POST',
      body: PAYMENT_COMPLETED_BODY,
      headers: { 'x-facilpay-signature': sign(PAYMENT_COMPLETED_BODY) },
    });

    const res = await handler(req);
    expect(res.status).toBe(500);
  });

  it('supports multiple secrets for key rotation', async () => {
    const OLD_SECRET = 'whsec_old_secret';
    const handler = createWebhookHandler({
      secret: [SECRET, OLD_SECRET],
      on: {},
    });

    // Signed with the old secret — should still pass during rotation window.
    const req = new Request('https://example.com/webhooks', {
      method: 'POST',
      body: PAYMENT_COMPLETED_BODY,
      headers: { 'x-facilpay-signature': sign(PAYMENT_COMPLETED_BODY, OLD_SECRET) },
    });

    const res = await handler(req);
    expect(res.status).toBe(200);
  });

  it('dispatches the refund.issued handler with the correct data shape', async () => {
    const onRefund = vi.fn();

    const handler = createWebhookHandler({
      secret: SECRET,
      on: { 'refund.issued': onRefund },
    });

    const req = new Request('https://example.com/webhooks', {
      method: 'POST',
      body: REFUND_ISSUED_BODY,
      headers: { 'x-facilpay-signature': sign(REFUND_ISSUED_BODY) },
    });

    const res = await handler(req);
    expect(res.status).toBe(200);
    expect(onRefund).toHaveBeenCalledOnce();
    const [calledWith] = onRefund.mock.calls[0] as [RefundIssuedEvent];
    expect(calledWith.data.paymentId).toBe('pay_001');
    expect(calledWith.data.amount).toBe(10);
  });

  it('uses generateTestHeader to sign the payload (integration)', async () => {
    const onCompleted = vi.fn();
    const handler = createWebhookHandler({ secret: SECRET, on: { 'payment.completed': onCompleted } });

    const req = new Request('https://example.com/webhooks', {
      method: 'POST',
      body: PAYMENT_COMPLETED_BODY,
      headers: { 'x-facilpay-signature': generateTestHeader(PAYMENT_COMPLETED_BODY, SECRET) },
    });

    const res = await handler(req);
    expect(res.status).toBe(200);
    expect(onCompleted).toHaveBeenCalledOnce();
  });
});

// ---------------------------------------------------------------------------
// Express adapter (createWebhookHandler.express)
// ---------------------------------------------------------------------------

function makeExpressContext(body: string | Buffer, signature?: string) {
  const statusMock = vi.fn().mockReturnValue({ json: vi.fn() });
  const req = {
    body,
    headers: signature ? { 'x-facilpay-signature': signature } : {},
    get: (name: string) => {
      const lower = name.toLowerCase();
      return lower === 'x-facilpay-signature' ? signature : undefined;
    },
  };
  const res = {
    sendStatus: vi.fn(),
    status: statusMock,
  };
  const next = vi.fn();
  return { req, res, next, statusMock };
}

describe('createWebhookHandler.express — Express adapter', () => {
  it('calls res.status(200) and the handler on a valid request', async () => {
    const onCompleted = vi.fn();
    const handler = createWebhookHandler.express({ secret: SECRET, on: { 'payment.completed': onCompleted } });

    const { req, res, next } = makeExpressContext(
      Buffer.from(PAYMENT_COMPLETED_BODY),
      sign(PAYMENT_COMPLETED_BODY),
    );

    await handler(req, res, next);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(onCompleted).toHaveBeenCalledOnce();
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 400 when the signature header is missing', async () => {
    const handler = createWebhookHandler.express({ secret: SECRET, on: {} });
    const { req, res, next } = makeExpressContext(Buffer.from(PAYMENT_COMPLETED_BODY));

    await handler(req, res, next);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 400 when the signature is wrong', async () => {
    const handler = createWebhookHandler.express({ secret: SECRET, on: {} });
    const { req, res, next } = makeExpressContext(
      Buffer.from(PAYMENT_COMPLETED_BODY),
      sign(PAYMENT_COMPLETED_BODY, 'wrong'),
    );

    await handler(req, res, next);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('returns 400 when the body is not a Buffer (json middleware ran first)', async () => {
    const handler = createWebhookHandler.express({ secret: SECRET, on: {} });
    const { req, res, next } = makeExpressContext(
      { type: 'already_parsed' } as unknown as Buffer,
      sign(PAYMENT_COMPLETED_BODY),
    );

    await handler(req, res, next);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('accepts a string body (non-Express frameworks)', async () => {
    const onCompleted = vi.fn();
    const handler = createWebhookHandler.express({ secret: SECRET, on: { 'payment.completed': onCompleted } });
    const { req, res, next } = makeExpressContext(
      PAYMENT_COMPLETED_BODY,
      sign(PAYMENT_COMPLETED_BODY),
    );

    await handler(req, res, next);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(onCompleted).toHaveBeenCalledOnce();
  });

  it('returns 500 when the handler throws', async () => {
    const handler = createWebhookHandler.express({
      secret: SECRET,
      on: {
        'payment.completed': async () => {
          throw new Error('oops');
        },
      },
    });

    const { req, res, next } = makeExpressContext(
      Buffer.from(PAYMENT_COMPLETED_BODY),
      sign(PAYMENT_COMPLETED_BODY),
    );

    await handler(req, res, next);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(next).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// onError / onUnhandled callbacks
// ---------------------------------------------------------------------------

function makeFetchRequest(body: string): Request {
  return new Request('https://example.com/webhooks', {
    method: 'POST',
    body,
    headers: { 'x-facilpay-signature': sign(body) },
  });
}

describe('createWebhookHandler — onError / onUnhandled (Fetch adapter)', () => {
  it('calls onError with the thrown error and event, and keeps the generic 500 body', async () => {
    const failure = new Error('DB write failed: secret connection string');
    const onError = vi.fn();
    const handler = createWebhookHandler({
      secret: SECRET,
      on: {
        'payment.completed': async () => {
          throw failure;
        },
      },
      onError,
    });

    const res = await handler(makeFetchRequest(PAYMENT_COMPLETED_BODY));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: 'Internal server error.' });
    expect(JSON.stringify(body)).not.toContain('secret connection string');
    expect(onError).toHaveBeenCalledOnce();
    const [error, event] = onError.mock.calls[0] as [unknown, FacilPayEvent];
    expect(error).toBe(failure);
    expect(event.id).toBe('evt_001');
  });

  it('calls onUnhandled when no handler is registered and still returns 200', async () => {
    const onUnhandled = vi.fn();
    const onError = vi.fn();
    const handler = createWebhookHandler({
      secret: SECRET,
      on: { 'refund.issued': vi.fn() },
      onUnhandled,
      onError,
    });

    const res = await handler(makeFetchRequest(PAYMENT_COMPLETED_BODY));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
    expect(onUnhandled).toHaveBeenCalledOnce();
    expect((onUnhandled.mock.calls[0] as [FacilPayEvent])[0].type).toBe('payment.completed');
    expect(onError).not.toHaveBeenCalled();
  });

  it('does not call onUnhandled when a handler is registered', async () => {
    const onUnhandled = vi.fn();
    const handler = createWebhookHandler({
      secret: SECRET,
      on: { 'payment.completed': vi.fn() },
      onUnhandled,
    });

    const res = await handler(makeFetchRequest(PAYMENT_COMPLETED_BODY));
    expect(res.status).toBe(200);
    expect(onUnhandled).not.toHaveBeenCalled();
  });

  it('does not call the callbacks when the signature is invalid', async () => {
    const onUnhandled = vi.fn();
    const onError = vi.fn();
    const handler = createWebhookHandler({ secret: SECRET, on: {}, onUnhandled, onError });

    const req = new Request('https://example.com/webhooks', {
      method: 'POST',
      body: PAYMENT_COMPLETED_BODY,
      headers: { 'x-facilpay-signature': sign(PAYMENT_COMPLETED_BODY, 'wrong') },
    });

    const res = await handler(req);
    expect(res.status).toBe(400);
    expect(onUnhandled).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('keeps the 500 response when onError throws', async () => {
    const handler = createWebhookHandler({
      secret: SECRET,
      on: {
        'payment.completed': () => {
          throw new Error('handler failed');
        },
      },
      onError: async () => {
        throw new Error('logger failed');
      },
    });

    const res = await handler(makeFetchRequest(PAYMENT_COMPLETED_BODY));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Internal server error.' });
  });

  it('keeps the 200 response when onUnhandled throws', async () => {
    const handler = createWebhookHandler({
      secret: SECRET,
      on: {},
      onUnhandled: () => {
        throw new Error('logger failed');
      },
    });

    const res = await handler(makeFetchRequest(PAYMENT_COMPLETED_BODY));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });
});

describe('createWebhookHandler.express — onError / onUnhandled', () => {
  it('calls onError and responds 500 with a generic body', async () => {
    const failure = new Error('boom');
    const onError = vi.fn();
    const handler = createWebhookHandler.express({
      secret: SECRET,
      on: {
        'payment.completed': () => {
          throw failure;
        },
      },
      onError,
    });

    const { req, res, next, statusMock } = makeExpressContext(
      Buffer.from(PAYMENT_COMPLETED_BODY),
      sign(PAYMENT_COMPLETED_BODY),
    );

    await handler(req, res, next);
    expect(res.status).toHaveBeenCalledWith(500);
    const json = statusMock.mock.results[0]?.value.json as ReturnType<typeof vi.fn>;
    expect(json).toHaveBeenCalledWith({ error: 'Internal server error.' });
    expect(onError).toHaveBeenCalledOnce();
    const [error, event] = onError.mock.calls[0] as [unknown, FacilPayEvent];
    expect(error).toBe(failure);
    expect(event.type).toBe('payment.completed');
    expect(next).not.toHaveBeenCalled();
  });

  it('calls onUnhandled and responds 200', async () => {
    const onUnhandled = vi.fn();
    const handler = createWebhookHandler.express({ secret: SECRET, on: {}, onUnhandled });

    const { req, res, next } = makeExpressContext(
      Buffer.from(REFUND_ISSUED_BODY),
      sign(REFUND_ISSUED_BODY),
    );

    await handler(req, res, next);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(onUnhandled).toHaveBeenCalledOnce();
    expect((onUnhandled.mock.calls[0] as [FacilPayEvent])[0].type).toBe('refund.issued');
  });

  it('keeps the response when either callback throws', async () => {
    const throwing = () => {
      throw new Error('callback failed');
    };

    const errorHandler = createWebhookHandler.express({
      secret: SECRET,
      on: { 'payment.completed': throwing },
      onError: throwing,
    });
    const errorCtx = makeExpressContext(
      Buffer.from(PAYMENT_COMPLETED_BODY),
      sign(PAYMENT_COMPLETED_BODY),
    );
    await errorHandler(errorCtx.req, errorCtx.res, errorCtx.next);
    expect(errorCtx.res.status).toHaveBeenCalledWith(500);

    const unhandledHandler = createWebhookHandler.express({
      secret: SECRET,
      on: {},
      onUnhandled: throwing,
    });
    const unhandledCtx = makeExpressContext(
      Buffer.from(PAYMENT_COMPLETED_BODY),
      sign(PAYMENT_COMPLETED_BODY),
    );
    await unhandledHandler(unhandledCtx.req, unhandledCtx.res, unhandledCtx.next);
    expect(unhandledCtx.res.status).toHaveBeenCalledWith(200);
  });
});

// ---------------------------------------------------------------------------
// Fastify adapter (createWebhookHandler.fastify)
// ---------------------------------------------------------------------------

function makeFastifyContext(
  options: { body?: unknown; rawBody?: string | Buffer; signature?: string | string[] } = {},
) {
  const request = {
    headers: options.signature !== undefined ? { 'x-facilpay-signature': options.signature } : {},
    body: options.body,
    rawBody: options.rawBody,
  };
  const reply: FastifyReply & { statusCode: number; payload: unknown } = {
    statusCode: 200,
    payload: undefined,
    code(statusCode: number) {
      reply.statusCode = statusCode;
      return reply;
    },
    send(payload?: unknown) {
      reply.payload = payload;
      return reply;
    },
  };
  return { request, reply };
}

describe('createWebhookHandler.fastify — Fastify adapter', () => {
  it('responds 200 and calls the handler with a Buffer body', async () => {
    const onCompleted = vi.fn();
    const handler = createWebhookHandler.fastify({
      secret: SECRET,
      on: { 'payment.completed': onCompleted },
    });
    const { request, reply } = makeFastifyContext({
      body: Buffer.from(PAYMENT_COMPLETED_BODY),
      signature: sign(PAYMENT_COMPLETED_BODY),
    });

    const returned = await handler(request, reply);
    expect(returned).toBe(reply);
    expect(reply.statusCode).toBe(200);
    expect(reply.payload).toEqual({ received: true });
    expect(onCompleted).toHaveBeenCalledOnce();
    expect((onCompleted.mock.calls[0] as [PaymentCompletedEvent])[0].data.id).toBe('pay_001');
  });

  it('prefers request.rawBody over a parsed body', async () => {
    const onCompleted = vi.fn();
    const handler = createWebhookHandler.fastify({
      secret: SECRET,
      on: { 'payment.completed': onCompleted },
    });
    const { request, reply } = makeFastifyContext({
      body: JSON.parse(PAYMENT_COMPLETED_BODY),
      rawBody: PAYMENT_COMPLETED_BODY,
      signature: sign(PAYMENT_COMPLETED_BODY),
    });

    await handler(request, reply);
    expect(reply.statusCode).toBe(200);
    expect(onCompleted).toHaveBeenCalledOnce();
  });

  it('accepts a string body', async () => {
    const handler = createWebhookHandler.fastify({ secret: SECRET, on: {} });
    const { request, reply } = makeFastifyContext({
      body: PAYMENT_COMPLETED_BODY,
      signature: sign(PAYMENT_COMPLETED_BODY),
    });

    await handler(request, reply);
    expect(reply.statusCode).toBe(200);
  });

  it('returns 400 with a clear error when the raw body is unavailable', async () => {
    const onCompleted = vi.fn();
    const handler = createWebhookHandler.fastify({
      secret: SECRET,
      on: { 'payment.completed': onCompleted },
    });
    const { request, reply } = makeFastifyContext({
      body: JSON.parse(PAYMENT_COMPLETED_BODY),
      signature: sign(PAYMENT_COMPLETED_BODY),
    });

    await handler(request, reply);
    expect(reply.statusCode).toBe(400);
    expect((reply.payload as { error: string }).error).toMatch(/Raw body unavailable/);
    expect(onCompleted).not.toHaveBeenCalled();
  });

  it('returns 400 when the signature header is missing', async () => {
    const handler = createWebhookHandler.fastify({ secret: SECRET, on: {} });
    const { request, reply } = makeFastifyContext({ body: Buffer.from(PAYMENT_COMPLETED_BODY) });

    await handler(request, reply);
    expect(reply.statusCode).toBe(400);
    expect(reply.payload).toEqual({ error: 'Invalid webhook signature.' });
  });

  it('returns 400 when the signature is wrong', async () => {
    const handler = createWebhookHandler.fastify({ secret: SECRET, on: {} });
    const { request, reply } = makeFastifyContext({
      body: Buffer.from(PAYMENT_COMPLETED_BODY),
      signature: sign(PAYMENT_COMPLETED_BODY, 'wrong'),
    });

    await handler(request, reply);
    expect(reply.statusCode).toBe(400);
    expect(reply.payload).toEqual({ error: 'Invalid webhook signature.' });
  });

  it('uses the first value when the signature header is repeated', async () => {
    const handler = createWebhookHandler.fastify({ secret: SECRET, on: {} });
    const { request, reply } = makeFastifyContext({
      body: Buffer.from(PAYMENT_COMPLETED_BODY),
      signature: [sign(PAYMENT_COMPLETED_BODY), 'ignored'],
    });

    await handler(request, reply);
    expect(reply.statusCode).toBe(200);
  });

  it('returns 500 with a generic body and calls onError when the handler throws', async () => {
    const onError = vi.fn();
    const handler = createWebhookHandler.fastify({
      secret: SECRET,
      on: {
        'payment.completed': async () => {
          throw new Error('oops');
        },
      },
      onError,
    });
    const { request, reply } = makeFastifyContext({
      body: Buffer.from(PAYMENT_COMPLETED_BODY),
      signature: sign(PAYMENT_COMPLETED_BODY),
    });

    await handler(request, reply);
    expect(reply.statusCode).toBe(500);
    expect(reply.payload).toEqual({ error: 'Internal server error.' });
    expect(onError).toHaveBeenCalledOnce();
  });

  it('calls onUnhandled when no handler is registered', async () => {
    const onUnhandled = vi.fn();
    const handler = createWebhookHandler.fastify({ secret: SECRET, on: {}, onUnhandled });
    const { request, reply } = makeFastifyContext({
      body: Buffer.from(PAYMENT_COMPLETED_BODY),
      signature: sign(PAYMENT_COMPLETED_BODY),
    });

    await handler(request, reply);
    expect(reply.statusCode).toBe(200);
    expect(onUnhandled).toHaveBeenCalledOnce();
  });
});

// ---------------------------------------------------------------------------
// Type-level assertions (compile-time only)
// ---------------------------------------------------------------------------

describe('type safety', () => {
  it('compiles: handler receives narrowed event type', () => {
    // This test exists only to verify the types compile; there is no runtime assertion.
    createWebhookHandler({
      secret: SECRET,
      on: {
        'payment.completed': (event) => {
          // event.data should be Payment
          const _id: string = event.data.id;
          const _amount: number = event.data.amount;
          void _id;
          void _amount;
        },
        'refund.issued': (event) => {
          const _pid: string = event.data.paymentId;
          void _pid;
        },
        test: (event) => {
          const _msg: string = event.data.message;
          void _msg;
        },
      },
    });
  });
});
