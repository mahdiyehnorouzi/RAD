# Commission notification worker

Commission SMS is not sent inside the API request that changes a commission. The business transaction writes a `CommissionNotification` outbox row. A separate worker delivers it after commit.

## Start

From `apps/api`, with the same `DATABASE_URL` and SMS environment as the API:

```bash
node dist/commission-notification-worker.js
```

Build with the existing API build first. The compiled worker uses Nest decorator metadata and only the outbox/database providers; do not run the old TypeScript script or bootstrap the full HTTP AppModule. Check the migrated database and compiled dependency graph without claiming rows or sending SMS using `node dist/commission-notification-worker.js --check`. The process requires an explicit `DATABASE_URL` from the environment, ignores local env files and never synchronizes the schema.

On the VPS this is a second process, not a timer inside `dist/main.js`. A systemd unit should use the same working directory, environment file, and user as the API, and stop it with `SIGTERM`. The process finishes the current batch and closes its database connections.

An authorized manager can also run one batch with `POST /admin/commission-notifications/process` and one SLA pass with `POST /admin/commission-notifications/evaluate-sla`. Those routes call the same service methods. They are an operational control, not a substitute for the worker process.

## Disable dispatch without losing intent

Set `RAD_COMMISSION_SMS_MODE=off` and restart the API and the worker. New lifecycle operations still insert outbox rows. The worker does not claim or send them. Set the mode back to `test` or `live` to deliver the pending rows. Do not delete the table to pause sending.

## Live provider configuration

`RAD_COMMISSION_SMS_TEMPLATES` is a JSON object of template key to Melipayamak body id. No production body id is stored in source. Until that map is filled with ids approved for this account, live mode suppresses `template_unconfigured` and must not be treated as production SMS readiness.

Melipayamak pattern sends do not provide a provider idempotency key. If the HTTP call times out after the provider accepted it, a financial template is marked `reconciliation_required` and is not sent again automatically. That is not exactly-once delivery. A second delivery callback for the same provider reference does not create another row. `submitted` means the provider accepted the send. `delivered` is set only by that callback.

Studio handoff and other methods that do not require a tracking number use `commission.handoff` or `commission.dispatched.untracked`. They are not delivery or completion messages. A tracked shipment uses `commission.dispatched` and includes the persisted tracking code.

## Environment

- `RAD_COMMISSION_SMS_MODE`: `off` (default), `test`, or `live`
- `RAD_COMMISSION_SMS_TEMPLATES`: JSON map, live only
- `STOREFRONT_ORIGIN` and `RAD_ADMIN_ORIGIN`: trusted link origins
- `RAD_COMMISSION_SMS_MANAGER_USER_IDS` and `RAD_COMMISSION_SMS_FINANCE_USER_IDS`: optional staff routing
- `RAD_COMMISSION_SMS_AGGREGATION_MS`: default 15 minutes
- `RAD_COMMISSION_SLA_RESPONSE_HOURS`: default 24
- `RAD_COMMISSION_SLA_REMINDER_COOLDOWN_HOURS`: default 24
- `RAD_COMMISSION_SLA_ESCALATION_HOURS`: default 24
- `RAD_COMMISSION_SMS_MAX_ATTEMPTS`: default 5
- `RAD_COMMISSION_SMS_CALLBACK_SECRET`: required for delivery-status callbacks; unset means the callback is rejected
- `RAD_COMMISSION_SMS_WORKER_INTERVAL_MS`: worker sleep, default 15000

Quote reminders use the quote `validUntil` already stored on the commission. The worker does not change it. An expired SLA does not reassign, cancel, or refund a commission.
