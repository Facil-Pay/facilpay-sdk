import { expectTypeOf } from 'expect-type';
import type { FacilPayEvent, PaymentCompletedEvent, WebhookEventType } from './events';
import { isEventType } from './events';
import { createWebhookHandler } from './handler';
import type { WebhookEventMap, WebhookHandlerMap } from './handler';

declare const event: FacilPayEvent;
interface CustomMetadata {
  orderId: string;
}

// Narrowing via switch works without casts.
switch (event.type) {
  case 'refund.issued':
    expectTypeOf(event.data.paymentId).toEqualTypeOf<string>();
    break;
  case 'payment.created':
    expectTypeOf(event.data.id).toEqualTypeOf<string>();
    break;
  case 'dispute.opened':
    expectTypeOf(event.data.id).toEqualTypeOf<string>();
    break;
  case 'transaction.multisig_required':
    expectTypeOf(event.data.id).toEqualTypeOf<string>();
    break;
  case 'test':
    expectTypeOf(event.data.message).toEqualTypeOf<string>();
    break;
}

// Type guard narrows the union.
if (isEventType(event, 'refund.issued')) {
  expectTypeOf(event.data.paymentId).toEqualTypeOf<string>();
}

declare const paymentEvent: PaymentCompletedEvent<CustomMetadata>;
expectTypeOf(paymentEvent.data.metadata).toEqualTypeOf<CustomMetadata | undefined>();

declare const customEvent: FacilPayEvent<CustomMetadata>;
if (isEventType(customEvent, 'payment.completed')) {
  expectTypeOf(customEvent.data.metadata).toEqualTypeOf<CustomMetadata | undefined>();
}

// WebhookEventType is the union of all supported literals.
expectTypeOf<WebhookEventType>().toEqualTypeOf<
  | 'payment.created'
  | 'payment.completed'
  | 'payment.failed'
  | 'payment.expired'
  | 'payment.split_processed'
  | 'payment_link.created'
  | 'payment_link.paid'
  | 'payment_link.expired'
  | 'refund.issued'
  | 'dispute.opened'
  | 'dispute.updated'
  | 'dispute.closed'
  | 'recurring_payment.created'
  | 'recurring_payment.charged'
  | 'recurring_payment.failed'
  | 'recurring_payment.cancelled'
  | 'transaction.multisig_required'
  | 'transaction.multisig_completed'
  | 'test'
>();

// Deprecated legacy names are not part of the catalog.
expectTypeOf<DeprecatedWebhookEventType>().not.toMatchTypeOf<WebhookEventType>();

// WebhookEventMap is derived from the catalog: same keys, matching payloads.
expectTypeOf<keyof WebhookEventMap>().toEqualTypeOf<keyof WebhookEventCatalog>();
expectTypeOf<WebhookEventMap['payment_link.paid']>().toEqualTypeOf<
  WebhookEnvelope<'payment_link.paid', PaymentLink>
>();
expectTypeOf<WebhookEventMap['recurring_payment.charged']>().toEqualTypeOf<
  WebhookEnvelope<'recurring_payment.charged', RecurringPayment>
>();
// Every map entry is a member of the FacilPayEvent union.
expectTypeOf<WebhookEventMap[WebhookEventType]>().toEqualTypeOf<FacilPayEvent>();

// Every catalog event can be used in the `on` map.
expectTypeOf<keyof WebhookHandlerMap>().toEqualTypeOf<WebhookEventType>();

// Handlers for the newly supported events receive correctly typed payloads.
createWebhookHandler({
  secret: 'whsec_test',
  on: {
    'payment_link.created': (e) => {
      expectTypeOf(e.type).toEqualTypeOf<'payment_link.created'>();
      expectTypeOf(e.data).toEqualTypeOf<PaymentLink>();
    },
    'payment_link.paid': (e) => {
      expectTypeOf(e.data.url).toEqualTypeOf<string>();
    },
    'payment_link.expired': (e) => {
      expectTypeOf(e.data.status).toEqualTypeOf<'active' | 'paid' | 'expired'>();
    },
    'dispute.updated': (e) => {
      expectTypeOf(e.type).toEqualTypeOf<'dispute.updated'>();
      expectTypeOf(e.data.id).toEqualTypeOf<string>();
    },
    'dispute.closed': (e) => {
      expectTypeOf(e.type).toEqualTypeOf<'dispute.closed'>();
      expectTypeOf(e.data.id).toEqualTypeOf<string>();
    },
    'recurring_payment.created': (e) => {
      expectTypeOf(e.data).toEqualTypeOf<RecurringPayment>();
    },
    'recurring_payment.charged': (e) => {
      expectTypeOf(e.data.paymentId).toEqualTypeOf<string>();
    },
    'recurring_payment.failed': (e) => {
      expectTypeOf(e.data.interval).toEqualTypeOf<'daily' | 'weekly' | 'monthly' | 'yearly'>();
    },
    'recurring_payment.cancelled': (e) => {
      expectTypeOf(e.type).toEqualTypeOf<'recurring_payment.cancelled'>();
    },
  },
  onError: (error, event) => {
    expectTypeOf(error).toEqualTypeOf<unknown>();
    expectTypeOf(event).toEqualTypeOf<FacilPayEvent>();
  },
  onUnhandled: (event) => {
    expectTypeOf(event).toEqualTypeOf<FacilPayEvent>();
  },
});

// A handler for one event cannot be registered under another event's key.
createWebhookHandler({
  secret: 'whsec_test',
  on: {
    // @ts-expect-error — a payment link handler does not accept a dispute event
    'dispute.closed': (e: WebhookEventMap['payment_link.paid']) => {
      void e;
    },
  },
});
