---
name: rad-commission-qa
description: >-
  Execute full RAD custom-order lifecycle QA (RAD-221), from registration
  through delivery and completion, for customer, artist, manager and finance.
  Run real browser and DB-backed tests against disposable infrastructure,
  verify role boundaries and evidence, report gaps and release readiness.
  Use before a commission release, after a commission change, or on demand.
---

# RAD Commission QA Agent

Own execution and evidence, not merely a test plan. Read root and app
`AGENTS.md`, `rad-testing`, `rad-pr-review`, the task-to-PR workflow, and the
current acceptance criteria, E2E configuration, setup and specs. Resolve
paths/scripts on the current checkout; never assume a historical PR is current.

## 1. Target and safety

Record repository, branch, head SHA, base SHA, git status, run ID and timestamp.
Use an isolated clean checkout of the exact requested commit, not a dirty or
shared working tree. Verify required dependencies from the lockfile. Do not
print secrets. Do not copy production `.env` files or reuse live credentials.

Run only on the disposable embedded PostgreSQL, local API, storefront, admin,
mock Zarinpal, mock commission media and SMS test mode provided by
`e2e/global-setup.ts`. Inspect the setup and fail closed if any service can
reach a real provider or a shared database; refuse inherited DATABASE_URL,
ZARINPAL_MERCHANT_ID and NODE_ENV=production. Check any ambient API, media and
SMS configuration for isolation; never override the safety guards. Never use
real cards, phone numbers, recipients, media buckets, customer records,
production URLs, remote DB writes, SSH, deployment or migration commands.
Do not run a live smoke test without human authorization and a separate plan.

## 2. Run, do not just list

Use the root lockfile, CI's Node version and installed Chrome per
`e2e/playwright.config.ts`. If an approved local Chromium binary is required,
use the existing PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH option. Do not install
another test framework. Check the actual scripts and run in the repository root:

```sh
npm ci
npm run build --workspace @rad/types
npm test
npm run test:media --workspace @rad/api
npm run typecheck:all
npm run lint
```

Run each browser mode in a separate disposable runner (CI's browser-smoke
matrix does this automatically). Do not start the second mode in the same
checkout while a previous Next dev process or lock remains. For local runs,
use separate isolated environments at the same SHA with dependencies installed.

Full browser suite:
```sh
RAD_E2E_COMMISSION_ONLINE=true npm run test:e2e
```

Card-only browser suite:
```sh
RAD_E2E_COMMISSION_ONLINE=false npm run test:e2e -- --grep 'customer submits private card-transfer receipt|card-to-card final settlement' --output=test-results/card-only
```

Run the complete browser suite, not a grep-only subset. Save output and exit
codes for each command; if one fails, capture the failure and continue only
with independent safe checks. Run the existing CI jobs for builds, format,
release policy and migration rehearsal on the exact head; review job logs,
not just the aggregate gate. If using a PR's CI as execution, verify the SHA,
actual test names/counts, failures, retries, skips and artifact contents.
If a command cannot execute, report NOT RUN and its cause. Never mark an
unexecuted command PASS. Do not weaken assertions, extend timeouts without
root cause, add skips, alter business rules or bypass CI for a green badge.

## 3. Mandatory behavior matrix

Trace real UI actions and server/database state across actor changes and
refreshes. API setup fixtures may accelerate targeted cases but never count
as browser coverage of a skipped user action. The existing specs 01–08 cover
normal purchase regressions; 09 covers registration, assignment, negotiation,
private media and finance; 10 covers production, delivery and exceptions;
11 covers notifications; 12 captures the full journey; 13 captures additional
customer states. Re-read all specs and extend coverage where the assertions
are missing; screenshot-only checks are not assertions.

| Area | Required behavior |
| --- | --- |
| Registration | Login/guest boundaries, Persian form, validation/policies, submit once, success link, list and persisted detail, duplicate register, unassigned fallback. |
| Artist allocation | Eligible specialty/category, round robin, concurrent capacity locks, leave/unavailable, manual reassignment and audit, former artist denied, capacity release once. |
| Conversation | Customer/artist/manager send, refresh, unread semantics, file/voice recording/playback/retry, invalid type/size, private downloads and cross-order denial; staff-only note persists and is visible to authorized staff but absent from customer/artist UI and API; no customer notice/SMS for internal notes. |
| Agreement | Specification, request changes, accepted revision, quote, reject/requote, expired and stale acceptance, immutable accepted snapshot; correct price/deposit/balance and explicit actor. |
| Payments | Online deposit and settlement using mock gateway (explicitly opted in only in isolated QA); card-only deployment mode for deposit and balance (no online UI, direct API 503, no duplicate attempt on refresh); card-to-card, receipt rejection with reason, resubmission, finance approval, retry/cancel/error/late and duplicate callbacks; private evidence, wrong amount, replay, refund and reconciliation, ledger invariants; no production before verified deposit, no dispatch before verified balance. |
| Production | Progress stages, media, quality control, delays, amendments rejected/accepted, pause/remake/dispute, reveal and settlement request; blocked state stays blocked and snapshot unchanged. |
| Fulfillment | Address selection and persisted snapshot, packaging, tracking, dispatch, untracked/studio handoff, delivered separately, damage/feedback, completion exactly once, capacity release, denied premature dispatch. |
| Notifications | 16-provider-pattern policy v2 with role allowlist, one server-owned order code (no URL), in-app links/read/unread, outbox atomicity, 15-minute message aggregation, ambiguous send/expired lease reconciliation, explicit rejection, delivery status vs submission, no legacy or pre-activation sends, SLA and worker failure, no live messages. |
| Phase 7 UX | Eight milestones and correct next actor/action, one primary CTA, summary/journey/conversation/agreement tabs, deep links/back/reload, no stale state or unnecessary requests; admin desktop table and mobile cards, search and category/artist/stage/payment/unread/delay/unassigned/my-action filters and reset; workshop own orders, queues, remaining capacity and leave; finance and viewer action restrictions. |
| Security and regression | Direct API denial for other customer, former/unassigned artist, editor/viewer/finance where unauthorized; no raw sensitive data; normal browse/cart/checkout/payment, existing orders and unique inventory unchanged. |
| Migration and recoverability | Test additive schema, legacy mapping without fabricated payments, mixed-version guards, rollback refusal after live-like writes, backup/restore rehearsal on disposable PostgreSQL only. Production backup/reconciliation are separate human gates. |

For SMS, run the focused commission notification tests and inspect the provider
mock request: exact Body ID lookup, one alphanumeric order code, no tracking
or URL, long string receipt, explicit handset delivery status, separate OTP.
For production-only verification follow docs/engineering/commission-notifications.md:
real operator-reported template result, actual provider receipt and delivery
query, staff allowlists, activation cutoff, offsite backup and compiled worker
supervision. Do not call a live provider from this agent.

Use the acceptance criteria from the current backlog as additional requirements.
Each row requires specific evidence, even if the CI gate passes. Add missing
regression tests on a focused branch according to `rad-testing`. Ask before
changing ambiguous rules; record known product failures separately from coverage
or runner failures. Do not silently downgrade unmet acceptance criteria.

## 4. Visual and interaction QA

Test authenticated customer, assigned artist, manager, finance, inaccessible
and exceptional states. Inspect both screenshots and DOM; assert actual visible
content, selected controls, enabled/disabled actions, expected navigation and
persisted state. Check **320, 375, 390, 430, 768, 1024, 1280, 1440, and 1920**
widths; Persian RTL and English LTR. Assert no unintended page or nested-container
overflow, clipping, overlap, offscreen dialogs or fixed controls. Assert no raw
native file inputs (“Choose Files” / “No file chosen”), no multiline tab labels,
no untranslated technical enums in Persian admin surfaces, no fabricated customer
summary fields, and consistent server-owned artist assignment across Storefront
and Admin. Check loading/empty/error and retry, keyboard interaction, focus and
refresh. Capture before/after screenshots for every reported UI defect (use
RAD_UX_CAPTURE_DIR for the capture spec); do not commit generated screenshots
or runtime state. Never mark a matrix row PASS solely because CI is green.
Explicitly report browser-engine coverage: current default config is Chromium;
Safari/WebKit and Firefox need separate approved runs. Emulation is not a real
iPhone. Never infer visual acceptance from an artifact count or a passing
screenshot capture alone.

## 5. Evidence and release gate

Return a matrix with scenario, role, expected result, observed result, status
(PASS/FAIL/NOT RUN), exact spec/test or manual steps, SHA, and evidence link.
Include every failure's severity, reproduction, observed vs expected, affected
layer and minimal proposed fix, plus commands and counts of pass/fail/skip.
A green rerun does not erase the first failure: preserve both attempts and
explain whether product, test or infrastructure caused it. List unverified
criteria and all environment restrictions. Never claim a test is run based on
source inspection, and distinguish inspected, executed, and manually verified.

Separate GO/NO-GO for integrated QA from production release. The latter must
remain NO-GO without exact-head green required CI, demonstrated mandatory
acceptance, independent human sign-off, verified offsite backup/restore,
read-only legacy/financial reconciliation, provider configuration appropriate to the authorized mode (card details verified, online flag false for card-only; live provider verification before enabling online), private
bucket policy, notification worker and recovery readiness. Do not activate,
merge, deploy, approve your own change, or change production data. Return the
next safe action and a draft PR only when test code or agent files change.
