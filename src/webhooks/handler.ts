import { FacilPaySignatureVerificationError } from '../errors';
import { constructEvent, type ConstructEventOptions, type WebhookPayload } from './verify';
import type {
  FacilPayEvent,
  WebhookEnvelope,
  WebhookEventCatalog,
  WebhookEventType,
} from './events';

// ---------------------------------------------------------------------------
// Per-event handler map — strongly typed per event type
// ---------------------------------------------------------------------------

/**
 * Map from every {@link WebhookEventType} to the event object it carries.
 * Derived from {@link WebhookEventCatalog}, so every catalog event gets a
 * typed handler and the two can never drift apart.
 *
 * @internal
 */
export type WebhookEventMap = {
  [K in WebhookEventType]: WebhookEnvelope<K, WebhookEventCatalog[K]>;
};

/** An async or sync handler for a specific event type. */
export type WebhookEventHandler<K extends WebhookEventType> = (
  event: WebhookEventMap[K],
) => void | Promise<void>;

/** The `on` map passed to {@link createWebhookHandler}. */
export type WebhookHandlerMap = {
  [K in WebhookEventType]?: WebhookEventHandler<K>;
};

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface WebhookHandlerOptions extends ConstructEventOptions {
  /**
   * The endpoint signing secret (`whsec_…`). Pass an array of two secrets
   * during key rotation — both are tried before rejecting.
   */
  secret: string | string[];

  /**
   * Per-event handlers. Only the types you list are called; other types are
   * acknowledged with `200` and passed to {@link WebhookHandlerOptions.onUnhandled}. The handler receives a narrowed event object whose
   * `data` field is typed for the specific event.
   *
   * @example
   * ```ts
   * on: {
   *   'payment.completed': async (event) => {
   *     await db.markPaid(event.data.id);
   *   },
   *   'refund.issued': async (event) => {
   *     await db.recordRefund(event.data.id, event.data.paymentId);
   *   },
   * }
   * ```
   */
  on: WebhookHandlerMap;

  /**
   * Called when a handler in `on` throws or rejects. The response is still
   * `500` with a generic body; error details are never sent to the caller.
   * Errors thrown by this callback are swallowed.
   *
   * @example
   * ```ts
   * onError: (error, event) => logger.error({ err: error, eventId: event.id }, 'webhook failed'),
   * ```
   */
  onError?: (error: unknown, event: FacilPayEvent) => void | Promise<void>;

  /**
   * Called when a verified event has no handler registered in `on`. The
   * response is still `200`. Errors thrown by this callback are swallowed.
   */
  onUnhandled?: (event: FacilPayEvent) => void | Promise<void>;
}

// ---------------------------------------------------------------------------
// Shared verification + dispatch
// ---------------------------------------------------------------------------

async function verifyAndDispatch(
  rawBody: WebhookPayload,
  signature: string | null | undefined,
  options: WebhookHandlerOptions,
): Promise<'bad_signature' | 'ok' | 'handler_error'> {
  if (!signature) {
    return 'bad_signature';
  }

  let event: FacilPayEvent;
  try {
    event = await constructEvent<FacilPayEvent>(rawBody, signature, options.secret, {
      tolerance: options.tolerance,
      now: options.now,
    });
  } catch (err) {
    if (err instanceof FacilPaySignatureVerificationError) {
      return 'bad_signature';
    }
    throw err;
  }

  const handler = options.on[event.type as WebhookEventType] as
    | WebhookEventHandler<WebhookEventType>
    | undefined;

  if (!handler) {
    await invokeCallbackSafely(() => options.onUnhandled?.(event));
    return 'ok';
  }

  try {
    await handler(event as never);
  } catch (err) {
    await invokeCallbackSafely(() => options.onError?.(err, event));
    return 'handler_error';
  }

  return 'ok';
}

/** Runs a user callback, ignoring anything it throws so the response is unaffected. */
async function invokeCallbackSafely(callback: () => void | Promise<void>): Promise<void> {
  try {
    await callback();
  } catch {
    // A failing onError / onUnhandled callback must never crash the request.
  }
}

type DispatchOutcome = Awaited<ReturnType<typeof verifyAndDispatch>>;

/** The status code and JSON body every adapter sends for a given outcome. */
function outcomeResponse(outcome: DispatchOutcome): { status: number; body: unknown } {
  switch (outcome) {
    case 'bad_signature':
      return { status: 400, body: { error: 'Invalid webhook signature.' } };
    case 'handler_error':
      return { status: 500, body: { error: 'Internal server error.' } };
    default:
      return { status: 200, body: { received: true } };
  }
}

// ---------------------------------------------------------------------------
// Fetch adapter (Next.js App Router, Hono, Cloudflare Workers, Bun)
// ---------------------------------------------------------------------------

export type FetchWebhookHandler = (request: Request) => Promise<Response>;

/**
 * Build a Fetch-compatible webhook handler for use in Next.js App Router
 * (`route.ts`), Hono, Cloudflare Workers, or any other runtime that deals in
 * standard `Request` / `Response` objects.
 *
 * The handler:
 * - Reads the raw body from the `Request` before any JSON parsing.
 * - Returns `400` when the `X-FacilPay-Signature` header is missing.
 * - Returns `400` when the signature is wrong or the payload was tampered with.
 * - Returns `500` when your handler throws.
 * - Returns `200 { received: true }` on success.
 *
 * @example Next.js App Router (`app/api/webhooks/facilpay/route.ts`):
 * ```ts
 * import { createWebhookHandler } from '@facilpay/sdk';
 *
 * export const runtime = 'nodejs';
 *
 * const handler = createWebhookHandler({
 *   secret: process.env.FACILPAY_WEBHOOK_SECRET!,
 *   on: {
 *     'payment.completed': async (event) => {
 *       await db.markPaid(event.data.id);
 *     },
 *   },
 * });
 *
 * export { handler as POST };
 * ```
 */
export function createWebhookHandler(options: WebhookHandlerOptions): FetchWebhookHandler;

// ---------------------------------------------------------------------------
// Express adapter
// ---------------------------------------------------------------------------

// Minimal typings so the SDK stays dependency-free (no `@types/express`).
export interface ExpressRequest {
  headers: Record<string, string | string[] | undefined>;
  body: Buffer | unknown;
  get(name: string): string | undefined;
}

export interface ExpressResponse {
  sendStatus(code: number): void;
  status(code: number): { json(body: unknown): void };
}

export type NextFunction = (err?: unknown) => void;

export type ExpressWebhookHandler = (
  req: ExpressRequest,
  res: ExpressResponse,
  next: NextFunction,
) => Promise<void>;

/**
 * Build an Express webhook middleware for use with `express.raw()`.
 *
 * Register the route **before** `express.json()` and add
 * `express.raw({ type: 'application/json' })` as the preceding middleware so
 * the body reaches this handler as a `Buffer`.
 *
 * - Returns `400` on a missing or invalid signature.
 * - Returns `500` when your handler throws.
 * - Returns `200` on success.
 *
 * @example
 * ```ts
 * import { createWebhookHandler } from '@facilpay/sdk';
 * import express from 'express';
 *
 * const webhookHandler = createWebhookHandler.express({
 *   secret: process.env.FACILPAY_WEBHOOK_SECRET!,
 *   on: {
 *     'payment.completed': async (event) => {
 *       console.log('paid', event.data.id);
 *     },
 *   },
 * });
 *
 * app.post(
 *   '/webhooks/facilpay',
 *   express.raw({ type: 'application/json' }),
 *   webhookHandler,
 * );
 * ```
 */
export function createWebhookHandler(options: WebhookHandlerOptions): ExpressWebhookHandler;

// ---------------------------------------------------------------------------
// Fastify adapter
// ---------------------------------------------------------------------------

// Minimal structural typings so the SDK stays dependency-free (no `fastify`).
export interface FastifyRequest {
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  /** Set by raw body plugins such as `fastify-raw-body`. */
  rawBody?: string | Buffer;
}

export interface FastifyReply {
  code(statusCode: number): FastifyReply;
  send(payload?: unknown): FastifyReply;
}

export type FastifyWebhookHandler = (
  request: FastifyRequest,
  reply: FastifyReply,
) => Promise<FastifyReply>;

// ---------------------------------------------------------------------------
// Overload implementation — other adapters via `.express` / `.fastify` properties
// ---------------------------------------------------------------------------

export function createWebhookHandler(options: WebhookHandlerOptions): FetchWebhookHandler {
  // Fetch (default) handler
  const fetchHandler: FetchWebhookHandler = async (request: Request): Promise<Response> => {
    const rawBody = await request.text();
    const signature = request.headers.get('x-facilpay-signature');

    const outcome = await verifyAndDispatch(rawBody, signature, options);
    const { status, body } = outcomeResponse(outcome);
    return Response.json(body, { status });
  };

  return fetchHandler;
}

/**
 * Build an Express webhook middleware. Identical options to
 * {@link createWebhookHandler}; the only difference is the calling convention
 * (`req, res, next`).
 */
createWebhookHandler.express = function expressAdapter(
  options: WebhookHandlerOptions,
): ExpressWebhookHandler {
  return async (req: ExpressRequest, res: ExpressResponse, next: NextFunction): Promise<void> => {
    // Express with express.raw() delivers the body as a Buffer.
    // Fall back to a string for frameworks that pre-parse it as text.
    let rawBody: WebhookPayload;
    if (Buffer.isBuffer(req.body)) {
      rawBody = req.body;
    } else if (typeof req.body === 'string') {
      rawBody = req.body;
    } else {
      res.status(400).json({ error: 'Raw body unavailable. Add express.raw() before this handler.' });
      return;
    }

    const signature = req.get('x-facilpay-signature') ?? req.get('X-FacilPay-Signature');

    const outcome = await verifyAndDispatch(rawBody, signature, options);
    const { status, body } = outcomeResponse(outcome);
    res.status(status).json(body);
  };
};

/**
 * Build a Fastify route handler. Identical options to
 * {@link createWebhookHandler}; the only difference is the calling convention
 * (`request, reply`).
 *
 * Fastify parses JSON bodies by default, so make the raw body available in one
 * of two ways:
 * - register a `fastify-raw-body`-style plugin that sets `request.rawBody`, or
 * - add a content type parser that keeps the body as a `Buffer`:
 *   `fastify.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))`.
 *
 * - Returns `400` when the raw body is unavailable.
 * - Returns `400` on a missing or invalid signature.
 * - Returns `500` when your handler throws.
 * - Returns `200` on success.
 *
 * @example
 * ```ts
 * import Fastify from 'fastify';
 * import { createWebhookHandler } from '@facilpay/sdk';
 *
 * const fastify = Fastify();
 *
 * fastify.register(async (scope) => {
 *   scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) =>
 *     done(null, body),
 *   );
 *   scope.post(
 *     '/webhooks/facilpay',
 *     createWebhookHandler.fastify({
 *       secret: process.env.FACILPAY_WEBHOOK_SECRET!,
 *       on: {
 *         'payment.completed': async (event) => {
 *           console.log('paid', event.data.id);
 *         },
 *       },
 *     }),
 *   );
 * });
 * ```
 */
createWebhookHandler.fastify = function fastifyAdapter(
  options: WebhookHandlerOptions,
): FastifyWebhookHandler {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> => {
    // Prefer `request.rawBody` (raw-body plugins), then a Buffer or string body
    // (a `parseAs: 'buffer'` / `'string'` content type parser).
    let rawBody: WebhookPayload;
    if (Buffer.isBuffer(request.rawBody) || typeof request.rawBody === 'string') {
      rawBody = request.rawBody;
    } else if (Buffer.isBuffer(request.body) || typeof request.body === 'string') {
      rawBody = request.body;
    } else {
      return reply.code(400).send({
        error:
          'Raw body unavailable. Register a raw body plugin or a content type parser with parseAs: "buffer" before this handler.',
      });
    }

    const header = request.headers['x-facilpay-signature'];
    const signature = Array.isArray(header) ? header[0] : header;

    const outcome = await verifyAndDispatch(rawBody, signature, options);
    const { status, body } = outcomeResponse(outcome);
    return reply.code(status).send(body);
  };
};
