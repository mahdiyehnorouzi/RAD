# RAD-194 — Commission lifecycle contract v1

Status: Phase 1 contract implemented on `feat/rad-194-commission-lifecycle` (PR #230; not merged or deployed).
Scope: RAD-194–197 contract, shared model, server-authoritative command boundary, additive legacy migration, dry-run inventory and role/object authorization. Round-robin allocation, capacity management, quote creation/acceptance, production, shipment, SMS/outbox, gateway/settlement and full lifecycle UI remain later work (RAD-198+). Phase 1 includes a gated manual receipt-evidence foundation: the customer can persist a receipt only against a server-persisted accepted quote, and finance-authorized staff can approve/reject that evidence without advancing production or settlement.

## Existing behavior and boundaries

The Commission entity stores ownerKey and JSONB payload. API commission.types.ts, storefront making types and admin-data.ts duplicate stage contracts. Customer saveMine only changes brief/title/name; legacy workshop save delegates to saveAdmin and can replace workflow/payment fields. listWorkshop reads all rows after a role check. Factory assigns a fixed artist name. Frontend deposit and balance actions simulate paid state; artistShip advances directly to complete. Existing row locks, append-only message paths, operation IDs and per-message unread behavior must be retained. Existing purchases and inventory must remain unchanged.

## State model

The customer sees eight milestones; internal phase and outstanding action are separate. A message does not automatically advance phase. Server derives actor and permissions, never from client claims.

| Phase | Customer label | Typical next action |
| --- | --- | --- |
| submitted | ثبت درخواست | system: allocate; admin if none |
| review | بررسی و نهایی‌سازی ایده | assigned artist or customer |
| quote | قیمت و زمان‌بندی | assigned artist or customer |
| deposit | پیش‌پرداخت | customer, finance or payment system |
| making | ساخت اثر | artist; customer for explicit checkpoint |
| balance | آماده شدن اثر و تسویه | customer, finance or payment system |
| fulfillment | بسته‌بندی و ارسال | artist or authorized fulfillment staff |
| delivered | تحویل سفارش | none |
| declined / cancelled | رد شده / لغو شده | none |

Orthogonal data: assignment (unassigned/assigned), latest specification revision and approval, latest quote revision and approval/expiry, payment intents and verification, production checkpoints, shipment (not_ready/ready/dispatched/delivered), exception/hold and pending action. A hold blocks incompatible transitions but does not erase the phase. Do not equate shipment dispatch with delivery.

## Command and transition matrix

Lifecycle commands run against fresh locked state, with authenticated principal, assignment/ownership and permission checks, expected revision, operation ID and persisted idempotency receipt. Invalid phase/guard returns conflict, unauthorized access returns forbidden/not found without leaking data. Identical operation retry returns prior result; reuse with different input conflicts. The current Phase 1 command API implements assign/unassign, start review, review decisions and customer cancellation; it does not yet expose financial, quote acceptance, production or fulfillment commands. Existing content saves are allowlisted and cannot write workflow/payment/audit fields.

| Command | Authorized actor | From → to | Required guard |
| --- | --- | --- | --- |
| submit | customer | new → submitted | valid brief and policies; stable request key |
| assign / reassign | assignment manager | submitted/review → same phase | active artist account; category/capacity round robin is RAD-198/199 |
| start review | assigned artist / authorized manager | submitted → review | active assignment; no reconciliation hold |
| request clarification / reply | artist / customer | review → review | authorized thread participant; explicit requested action |
| propose specification | assigned artist | review → review | immutable new revision |
| accept specification | customer | review → quote | latest revision; outstanding change resolved |
| request specification change | customer | review → review | latest revision; reason |
| send quote | assigned artist | review/quote → quote | latest specification; if no revision needed, offer includes exact spec for joint acceptance |
| request revised quote | customer | quote → quote | latest offered revision; reason; old offer withdrawn |
| accept quote | customer | quote → deposit | latest unexpired quote; matching specification accepted atomically; immutable snapshot |
| initiate payment | customer | deposit/balance → same | verified ownership; server amount and currency; current approved quote |
| submit receipt | customer | deposit/balance → same | private receipt, reference, duplicate checks, bounded retries |
| verify / reject receipt | finance | deposit/balance → same | matching intent, bank reconciliation; reason for rejection |
| verify gateway | payment system | deposit/balance → same | provider verification and exact amount; unique provider reference; idempotent |
| start making | assigned artist | deposit → making | verified deposit, approved snapshot, no hold |
| publish progress | assigned artist | making → making | optional category checkpoint; media permissions |
| request production change | artist | making → making | versioned impact on price/time/spec; hold affected operation until customer accepts |
| report issue / resolve | customer/artist / authorized manager | active → same | logged evidence, reason and explicit resolution; no unilateral financial change |
| publish final work | assigned artist | making → balance | final photo, QC and no blocking issue |
| mark ready | fulfillment staff | balance → fulfillment | verified full balance, address and shipping terms confirmed, no hold |
| dispatch | fulfillment staff | fulfillment → fulfillment | ready shipment, tracking or documented delivery method |
| confirm delivery | customer / authorized staff / carrier system | fulfillment → delivered | dispatched shipment and delivery evidence |
| withdraw | customer | submitted/review/quote → cancelled | no payment commitment or unresolved intent |
| request cancellation | customer | deposit/making/balance/fulfillment → same | review required; no automatic refund or cancellation |
| resolve cancellation | manager + finance if money affected | active → cancelled or same | approved policy, payment reconciliation and audit |
| request reassignment | assigned artist | review → review | reason; manager/system decides; no automatic decline |
| decline | authorized manager | submitted/review/quote → declined | reason, no viable alternative, no unresolved payment |

Messages remain available throughout active phases and may be retained read-only after delivery; post-delivery support uses authorized support flow. Payment confirmation and manufacturing start are distinct actions. Payment verification is not a user-settable status.

## Money and roles

Separate deposit and balance obligations from attempts. Integer currency amount with explicit unit (storefront toman, provider unit converted once on server); approved quote fixes total, deposit, balance, shipping terms, time window and expiry. Recommended defaults (configurable, not hardcoded policy): 50% deposit, 72h quote validity, 24h initial response; production lead time starts on verified deposit. RAD account receives funds; finance approves manual receipts, never artist role alone. Finance-only actions require `commission.finance.review`, which is independent from commission write and assignment, and record the authenticated principal, timestamp, decision and reason. Receipt images and their SHA-256 are persisted in a private evidence table; client-supplied amount/payment status and legacy payment JSON are never evidence. Manual review updates only the relevant payment evidence/status; it does not start production, confirm gateway settlement or mutate ready-made inventory.

Customer scope: ownerKey matched to authenticated identity. Artist scope: immutable assigned artist user ID, not display name; check every list/read/write/message/attachment, inside locked transaction for mutations. Unassigned legacy orders visible to authorized staff only once the new scoped workflow is activated. Manager reassignment and finance privileges separate; staff authorization uses existing permission system, not a broad role shortcut. Customer projection explicitly allowlists fields; no internal notes, staff audit, private receipt data or another customer's identifiers. Media access is authorized and private.

## Compatibility and migration (RAD-196)

Use additive versioned schema and staged rollout, not in-place destructive rewriting. The migration adds nullable `Commission.lifecycle`, durable command receipts, private receipt evidence and a compatibility trigger. Existing rows get a conservative phase candidate, no assigned user, pending payment/shipment state, revision zero, and reconciliation flags; every migrated legacy row remains blocked. The dry-run command opens an explicit local/remote `DATABASE_URL` read-only transaction and reports phase/flag counts before operators run the migration. PostgreSQL integration tests exercise the migration/release interval and rollback. Never infer assigned user from artist display name. Never infer verified funds from a legacy paid flag, or delivered from complete. Reconcile independently before enabling next actions.

| Legacy stage | Proposed phase | Caveat |
| --- | --- | --- |
| design_submitted | submitted | assignment unknown |
| feasibility | review | preserve outstanding clarification |
| quote | quote | validate existing proposal |
| approval_deposit | quote or deposit | deposit only with evidence of accepted revision |
| making/pre_kiln/firing | making | retain checkpoints and flag missing payment evidence |
| reveal | balance | verify final work/QC evidence |
| shipping | balance or fulfillment | verify settlement and shipment independently |
| complete | fulfillment or delivered | delivered only with independent evidence |
| declined | declined | preserve reason |

Unknown stages and ambiguous records enter staff reconciliation queue; do not silently coerce. The migration runs before API release. Its trigger blocks payload writes from the old API to normalized rows, while a lifecycle-aware API transaction sets `rad.commission_lifecycle_writer=v1` locally and writes payload and lifecycle together. Thus an update racing the migration either commits before the backfill and is classified, or waits and is rejected after the trigger is installed. Old-version inserts during the switch are immediately assigned a blocked lifecycle by the database trigger; subsequent legacy writes fail closed. Simulated payments stay pending. On a failed API release, rolling back the API keeps the guard active: reads continue, but legacy mutations fail explicitly. Retry by releasing the lifecycle-aware API. Do not remove the guard or revert the migration after command/financial audit records exist; the migration `down` refuses that rollback. Restore the verified pre-migration backup only as an explicit recovery action, never by overwriting newer verified financial evidence.

## Events and delivery

Write domain event and notification outbox in same transaction as mutation. Stable event ID and recipient/channel dedup; retry with backoff; failed SMS does not undo order. Recipients from server identity and permissions. Deep links to order/action after login, with ownership recheck. Aggregate chat SMS within configurable window while preserving per-message in-app unread. Never include receipts or private chat contents in SMS.

| Event | Recipients |
| --- | --- |
| submitted | customer, manager |
| assigned / reassigned | assigned artist; customer and manager on reassignment; notify former artist if necessary |
| assignment unavailable | manager |
| public message / clarification | other participant |
| specification proposed / accepted / revision requested | customer / artist / artist |
| quote sent / accepted / revision requested / expired | customer / artist / artist / both |
| receipt submitted / rejected | customer + finance / customer |
| payment verified | customer + assigned artist; finance audit |
| making started / important update / checkpoint | customer |
| delay / dispute / cancellation request | relevant parties and manager |
| final work ready | customer |
| ready to dispatch / dispatched / delivered | artist / customer / customer + artist |

## Implementation order and release gate

1. RAD-194 contract tests and reviewed state/actor/guard matrix.
2. RAD-195 shared lifecycle types, command handlers, expected revisions, row locks, durable idempotency receipts, scoped projections and allowlisted save paths.
3. RAD-196 reversible additive migration, conservative legacy classification, read-only dry-run and isolated PostgreSQL up/down preservation test.
4. RAD-197 shared commission permissions and object-level customer/artist guards, with role and IDOR regression tests; finance receipt evidence review is independent and evidence-backed.
5. RAD-198/199 add artist eligibility, category/capacity management, round-robin allocation and assignment history. RAD-200–203 and RAD-204–207 are implemented on the commission lifecycle branch: negotiation is in the parent, and payments, settlement, refunds and financial eligibility are in PR #233. Isolated browser coverage includes online and card-to-card deposits, final settlement, receipt rejection and resubmission, shipping eligibility only after a verified ledger balance, failed and late gateway payments, reconciliation, and partial refunds with private evidence. Production and shipment commands remain later work. `shippingAllowed` stays false until the ledger is fully settled, and `shipmentStatus` is not advanced by payment. Do not enable public production or fulfillment transitions until those commands exist.

Required automated cases: valid paths, forbidden actors/IDOR, wrong phase, stale quote, reject clarification stays in review, rejected receipt stays unpaid, forged paid client input ignored/rejected, duplicate callback/operation, concurrency and reassignment race, no eligible artist, legacy data preservation and rollback, shipment not delivery, hold blocking, SMS retry/dedup, cross-role projection. Existing commission conversation/concurrency and ready-made purchase tests must remain green. No live charges, SMS or production migration during development.
