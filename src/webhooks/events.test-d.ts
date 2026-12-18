import { expectTypeOf } from 'expect-type';
import type {
  DisputeClosedEvent,
  DisputeOpenedEvent,
  DisputeUpdatedEvent,
  FacilPayEvent,
  PaymentCompletedEvent,
  PaymentCreatedEvent,
  PaymentLinkCreatedEvent,
  PaymentLinkExpiredEvent,
  PaymentLinkPaidEvent,
  RecurringPaymentCancelledEvent,
  RecurringPaymentChargedEvent,
  RecurringPaymentCreatedEvent,
  RecurringPaymentFailedEvent,
  TestEvent,
  TransactionMultisigCompletedEvent,
  TransactionMultisigRequiredEvent,
  WebhookEventType,
} from './events';
import { isEventType } from './events';
import { createWebhookHandler } from './handler';
import type { WebhookEventMap, WebhookHandlerMap } from './handler';

declare const event: FacilPayEvent;

// Narrowing via switch works without casts.
switch (event.type) {
  case 'refund.issued':
    expectTypeOf(event.data.paymentId).toEqualTypeOf<string>();
    break;
  case 'payment.created':
    expectTypeOf(event.data.id).toEqualTypeOf<string>();
    break;
  case 'dispute.opened':
  case 'dispute.updated':
  case 'dispute.closed':
    expectTypeOf(event.data.paymentId).toEqualTypeOf<string>();
    break;
  case 'payment_link.paid':
    expectTypeOf(event.data.status).toEqualTypeOf<'active' | 'paid' | 'expired'>();
    break;
  case 'recurring_payment.charged':
    expectTypeOf(event.data.interval).toEqualTypeOf<'daily' | 'weekly' | 'monthly' | 'yearly'>();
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

// WebhookEventType is the union of all supported catalog literals.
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

// WebhookEventMap is derived from the catalog: every catalog key is present,
// and each entry is the typed envelope for that event.
expectTypeOf<keyof WebhookEventMap>().toEqualTypeOf<WebhookEventType>();
expectTypeOf<WebhookEventMap['payment.created']>().toEqualTypeOf<PaymentCreatedEvent>();
expectTypeOf<WebhookEventMap['payment.completed']>().toEqualTypeOf<PaymentCompletedEvent>();
expectTypeOf<WebhookEventMap['payment_link.created']>().toEqualTypeOf<PaymentLinkCreatedEvent>();
expectTypeOf<WebhookEventMap['payment_link.paid']>().toEqualTypeOf<PaymentLinkPaidEvent>();
expectTypeOf<WebhookEventMap['payment_link.expired']>().toEqualTypeOf<PaymentLinkExpiredEvent>();
expectTypeOf<WebhookEventMap['dispute.opened']>().toEqualTypeOf<DisputeOpenedEvent>();
expectTypeOf<WebhookEventMap['dispute.updated']>().toEqualTypeOf<DisputeUpdatedEvent>();
expectTypeOf<WebhookEventMap['dispute.closed']>().toEqualTypeOf<DisputeClosedEvent>();
expectTypeOf<
  WebhookEventMap['recurring_payment.created']
>().toEqualTypeOf<RecurringPaymentCreatedEvent>();
expectTypeOf<
  WebhookEventMap['recurring_payment.charged']
>().toEqualTypeOf<RecurringPaymentChargedEvent>();
expectTypeOf<
  WebhookEventMap['recurring_payment.failed']
>().toEqualTypeOf<RecurringPaymentFailedEvent>();
expectTypeOf<
  WebhookEventMap['recurring_payment.cancelled']
>().toEqualTypeOf<RecurringPaymentCancelledEvent>();
expectTypeOf<
  WebhookEventMap['transaction.multisig_required']
>().toEqualTypeOf<TransactionMultisigRequiredEvent>();
expectTypeOf<
  WebhookEventMap['transaction.multisig_completed']
>().toEqualTypeOf<TransactionMultisigCompletedEvent>();
expectTypeOf<WebhookEventMap['test']>().toEqualTypeOf<TestEvent>();

// Every catalog event can be registered in the `on` map with a correctly
// typed payload — including the events that were previously missing.
expectTypeOf<keyof WebhookHandlerMap>().toEqualTypeOf<WebhookEventType>();

createWebhookHandler({
  secret: 'whsec_test',
  on: {
    'payment.created': (event) => {
      expectTypeOf(event.data.id).toEqualTypeOf<string>();
    },
    'payment.completed': (event) => {
      expectTypeOf(event.data.id).toEqualTypeOf<string>();
    },
    'payment.failed': (event) => {
      expectTypeOf(event.data.id).toEqualTypeOf<string>();
    },
    'payment.expired': (event) => {
      expectTypeOf(event.data.id).toEqualTypeOf<string>();
    },
    'payment.split_processed': (event) => {
      expectTypeOf(event.data.id).toEqualTypeOf<string>();
    },
    'payment_link.created': (event) => {
      expectTypeOf(event).toEqualTypeOf<PaymentLinkCreatedEvent>();
      expectTypeOf(event.data.url).toEqualTypeOf<string>();
    },
    'payment_link.paid': (event) => {
      expectTypeOf(event).toEqualTypeOf<PaymentLinkPaidEvent>();
      expectTypeOf(event.data.status).toEqualTypeOf<'active' | 'paid' | 'expired'>();
    },
    'payment_link.expired': (event) => {
      expectTypeOf(event).toEqualTypeOf<PaymentLinkExpiredEvent>();
      expectTypeOf(event.data.expiresAt).toEqualTypeOf<string | undefined>();
    },
    'refund.issued': (event) => {
      expectTypeOf(event.data.paymentId).toEqualTypeOf<string>();
    },
    'dispute.opened': (event) => {
      expectTypeOf(event.data.paymentId).toEqualTypeOf<string>();
    },
    'dispute.updated': (event) => {
      expectTypeOf(event).toEqualTypeOf<DisputeUpdatedEvent>();
      expectTypeOf(event.data.paymentId).toEqualTypeOf<string>();
    },
    'dispute.closed': (event) => {
      expectTypeOf(event).toEqualTypeOf<DisputeClosedEvent>();
      expectTypeOf(event.data.paymentId).toEqualTypeOf<string>();
    },
    'recurring_payment.created': (event) => {
      expectTypeOf(event).toEqualTypeOf<RecurringPaymentCreatedEvent>();
      expectTypeOf(event.data.interval).toEqualTypeOf<'daily' | 'weekly' | 'monthly' | 'yearly'>();
    },
    'recurring_payment.charged': (event) => {
      expectTypeOf(event).toEqualTypeOf<RecurringPaymentChargedEvent>();
      expectTypeOf(event.data.paymentId).toEqualTypeOf<string>();
    },
    'recurring_payment.failed': (event) => {
      expectTypeOf(event).toEqualTypeOf<RecurringPaymentFailedEvent>();
      expectTypeOf(event.data.status).toEqualTypeOf<
        'active' | 'paused' | 'cancelled' | 'completed'
      >();
    },
    'recurring_payment.cancelled': (event) => {
      expectTypeOf(event).toEqualTypeOf<RecurringPaymentCancelledEvent>();
      expectTypeOf(event.data.id).toEqualTypeOf<string>();
    },
    'transaction.multisig_required': (event) => {
      expectTypeOf(event.data.id).toEqualTypeOf<string>();
    },
    'transaction.multisig_completed': (event) => {
      expectTypeOf(event.data.id).toEqualTypeOf<string>();
    },
    test: (event) => {
      expectTypeOf(event.data.message).toEqualTypeOf<string>();
    },
  },
});

// Deprecated legacy names are not canonical catalog events.
expectTypeOf<'payment.succeeded'>().not.toMatchTypeOf<WebhookEventType>();
expectTypeOf<'payment.refunded'>().not.toMatchTypeOf<WebhookEventType>();
expectTypeOf<'dispute.created'>().not.toMatchTypeOf<WebhookEventType>();
