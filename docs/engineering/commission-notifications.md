# Commission notification worker

## Production incident notes (RAD-226)

When Admin shows **SMS mode: off**, outbox rows stay `pending` with **zero delivery attempts**, and no handset messages arrive — that is **expected**: `CommissionNotificationsService.processBatch()` returns `{ skipped: true }` while `RAD_COMMISSION_SMS_MODE=off` (see `commission-notifications.service.ts`). Outbox rows are created at registration so templates and recipient resolution can be audited before activation; they are not a failure by themselves.

**Operator verification (no real SMS without approval):**

```bash
# On the VPS, same env as the API unit
cd /path/to/api-deploy
node dist/commission-notification-worker.js --check
systemctl status rad-commission-notification-worker.service   # must exist and match API env
journalctl -u rad-commission-notification-worker.service -n 50 --no-pager
```

Confirm `RAD_COMMISSION_SMS_MODE=off`, worker unit is enabled only after checklist step 3, and manager phone resolution (`RAD_COMMISSION_SMS_MANAGER_USER_IDS` / `RAD_COMMISSION_SMS_STAFF_DESTINATIONS`) for order `RAD-M-1405-0BF4BBCD`. Do not switch to `live` or replay legacy pending rows without explicit human approval — follow the activation checklist below.

Commission SMS is not sent inside the API request that changes a commission. The business transaction writes a `CommissionNotification` outbox row. A separate worker delivers it after commit.

## Start

From `apps/api`, with the same `DATABASE_URL` and SMS environment as the API:

```bash
node dist/commission-notification-worker.js
```

Build with the existing API build first. The compiled worker uses Nest decorator metadata and only the outbox/database providers; do not run the old TypeScript script or bootstrap the full HTTP AppModule. Check the migrated database and compiled dependency graph without claiming rows or sending SMS using `node dist/commission-notification-worker.js --check`. The process requires an explicit `DATABASE_URL` from the environment, ignores local env files and never synchronizes the schema.

On the VPS this is a second process, not a timer inside `dist/main.js`. A systemd unit should use the same working directory, environment file, and user as the API, and stop it with `SIGTERM`. The process finishes the current batch and closes its database connections.

An authorized manager can also run one batch with `POST /admin/commission-notifications/process` and one SLA pass with `POST /admin/commission-notifications/evaluate-sla`. Those routes call the same service methods. They are an operational control, not a substitute for the worker process.

## SMS policy v2 (16 patterns)

Only the allowlisted logical events/recipient roles in `const/live-patterns.ts`
produce SMS outbox rows. The historical template keys remain in source for audit
and permission checks; they are not 50 provider patterns. All existing in-app
notices and lifecycle/history writes keep their existing behavior. Registration
alerts the manager once; customer/artist message alerts aggregate in 15-minute
buckets. Receipt approval for a verified card deposit and online verified deposit
share the same provider template; reveal/QC alone does not request payment.
Settlement request is the trigger for the combined reveal/settle SMS. Shipping
and studio handoff are distinct; the tracking code is in the account, not SMS.
Decline is not quote expiry; neither produces SMS in this policy.

The only SMS variable is the server-owned order code. No links, amounts,
tracking codes, or message bodies are sent. The old OTP route and credentials
are not mutated. `RAD_COMMISSION_SMS_API_KEY` is an optional commission-only
credential; the existing password is the fallback. The provider may require
an API key/IP allowlist; verify with a single controlled live send first.

Use exactly these 16 string values in `RAD_COMMISSION_SMS_TEMPLATES` (confirmed
by the account owner, not independently verified at the provider):

```json
{"registered.customer":"632788","registered.manager":"632821","assigned":"632823","message":"632824","quote":"632826","receipt.review":"632830","receipt.rejected":"632833","deposit.verified":"632837","action":"632840","delay":"632842","settlement.requested":"632844","settlement.verified":"632849","dispatched":"632851","handoff":"632852","refund.completed":"632858","completed":"632859"}
```

Production activation requires all 16 unique IDs, a valid, nonfuture ISO
timestamp in `RAD_COMMISSION_SMS_LIVE_FROM`, credentials, and explicit
`RAD_COMMISSION_SMS_MANAGER_USER_IDS` and
`RAD_COMMISSION_SMS_FINANCE_USER_IDS` (comma-separated active authorized users).
Staff without a contact phone can receive SMS using a server-managed
`RAD_COMMISSION_SMS_STAFF_DESTINATIONS` JSON object that maps explicitly
allowlisted, active, authorized staff user IDs to their approved notification
mobile numbers (e.g. `{"staff-id":"09xxxxxxxxx"}`). Use canonical real numbers
in the protected environment only. The Worker validates the map and refuses
invalid or duplicate destinations within a role; unmapped staff use their
contact phone. This may match a separate customer account's phone: do not
alter either account, verifiedPhone, login, or database uniqueness. The setting
has no effect on customer/artist SMS. Use only destinations verified and
authorized by the operator.

Choose the activation timestamp only after the release and retain it across
restarts. Rows and commissions created before activation are suppressed in live
mode, explicitly excluding historical QA orders. V1 outbox rows are never
sent or manually retried under the v2 contract. Do not delete the outbox.
The worker `--check` fails if live config is incomplete without contacting
the provider. A manager-triggered batch also fails closed (skips processing).

Provider success needs a long decimal receipt string and RetStatus=1.
HTTP 5xx, lost responses and expired processing leases go to reconciliation
rather than automatic resend (including nonfinancial notifications). Explicit
rejection is failed, never a successful receipt. A submitted message is not
delivered; the supervised worker polls GetDeliveries2 on bounded batches,
preserving recID precision as a string. Only documented status 1 marks delivery;
explicit delivery failures and unresolved status after 72h require review.
Existing secret-validated callbacks remain optional; no provider webhook support
is assumed. Never manually retry a reconciliation item until a human confirms
it did not arrive. Verify the actual provider payload/status with the intended
test phone; mock tests do not establish compatibility.

## Production activation checklist (human approval required)

1. Leave SMS off for deployment. Make and verify a fresh offsite backup and
   migration approval. Verify exact-head CI and full QA first.
2. On the VPS verify the API unit's WorkingDirectory, EnvironmentFile, User and
   ExecStart. Configure the 16 IDs and approved staff IDs in the managed
   environment file without printing credentials. Verify the card-only flags
   and private storage preflight again.
3. Use a separate supervised unit (same service user and environment as API,
   ExecStart with the compiled worker, Restart=on-failure, After=rad-api.service,
   PartOf=rad-api.service). Run --check with SMS off before enabling the unit.
   Never use a second uncontrolled worker or an inline API timer.
4. Send one controlled message with the registration pattern and a synthetic
   alphanumeric order code to the operator's own phone, no customer PII.
   Confirm real handset receipt, then query GetDeliveries2 using the returned
   decimal receipt. Repeat financial/artist templates only with operator consent.
   If a provider rejects the order code or strips it, stop and correct the contract.
5. Set the approved live timestamp and mode only after explicit release approval;
   restart API and worker, observe the worker health and new outbox counts. Confirm
   no legacy/pre-activation SMS can send. Complete an explicitly labelled QA order
   using only operator accounts with real provider test consent; do not make real
   transfers or send real customer messages. Review reconciliation items.
6. Disable SMS by switching both processes back to off and restarting. Do not
   decrease the cutoff or replay legacy rows. Roll back via the signed release
   workflow only if applicable and after verifying schema compatibility.

## Operational environment

- `RAD_COMMISSION_SMS_MODE`: off (default), test, or live
- `RAD_COMMISSION_SMS_TEMPLATES`, `RAD_COMMISSION_SMS_LIVE_FROM`, explicit staff IDs: required in live
- `RAD_COMMISSION_SMS_API_KEY`: optional commission-only provider API key
- `RAD_COMMISSION_SMS_STAFF_DESTINATIONS`: optional staff-only destination map, restricted to configured staff IDs
- `RAD_COMMISSION_SMS_AGGREGATION_MS`: default 15 minutes
- `RAD_COMMISSION_SLA_RESPONSE_HOURS`: default 24
- `RAD_COMMISSION_SLA_REMINDER_COOLDOWN_HOURS`: default 24
- `RAD_COMMISSION_SLA_ESCALATION_HOURS`: default 24
- `RAD_COMMISSION_SMS_MAX_ATTEMPTS`: default 5 (explicit transient results only)
- `RAD_COMMISSION_SMS_CALLBACK_SECRET`: optional; unset means callbacks rejected
- `RAD_COMMISSION_SMS_WORKER_INTERVAL_MS`: default 15000

Quote reminders use the stored quote deadline. The worker does not reassign,
cancel, refund, or change lifecycle by sending a message.
