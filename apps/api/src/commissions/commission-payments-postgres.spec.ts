import "reflect-metadata";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import { DataSource } from "typeorm";
import { Commission } from "../database/entities/commission.entity";
import { CommissionPaymentAttempt } from "../database/entities/commission-payment-attempt.entity";
import { CommissionFinancialEvent } from "../database/entities/commission-financial-event.entity";
import { CommissionRefund } from "../database/entities/commission-refund.entity";
import { CommissionCommandReceipt } from "../database/entities/commission-command-receipt.entity";
import { CommissionPaymentEvidence } from "../database/entities/commission-payment-evidence.entity";
import { CommissionAttachment } from "../database/entities/commission-attachment.entity";
import { CommissionPaymentsService } from "./commission-payments.service";
import type { Actor } from "../common/identity";

let pg: EmbeddedPostgres;
let dir: string;
let source: DataSource;
let service: CommissionPaymentsService;
let originalFetch: typeof fetch;
let originalBase: string | undefined;
let originalSandbox: string | undefined;
let onlineFlag: string | undefined;
let gatewayCalls = 0;

const customer: Actor = {
  user: {
    id: "customer-1",
    name: "Customer",
    email: null,
    phone: null,
    role: "customer",
  },
  guestId: "guest-c",
};
const finance: Actor = {
  user: {
    id: "finance-1",
    name: "Finance",
    email: null,
    phone: null,
    role: "admin",
    adminRole: "finance",
  },
  guestId: "guest-f",
};

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "rad-commission-payments-pg-"));
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const value = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(value)));
    });
  });
  pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: "rad",
    password: "rad",
    port,
    persistent: false,
    postgresFlags: ["-c", "unix_socket_directories="],
    onLog: () => {},
    onError: () => {},
  } as never);
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("rad_test");
  const url = `postgresql://rad:rad@127.0.0.1:${port}/rad_test`;
  source = new DataSource({
    type: "postgres",
    url,
    entities: [
      Commission,
      CommissionPaymentAttempt,
      CommissionFinancialEvent,
      CommissionRefund,
      CommissionCommandReceipt,
      CommissionPaymentEvidence,
      CommissionAttachment,
    ],
    synchronize: true,
    logging: false,
  });
  await source.initialize();
  const identity = {
    key: (actor: Actor) => `user:${actor.user?.id ?? "none"}`,
  };
  const config = {
    get: (name: string) =>
      name === "COMMISSION_ONLINE_PAYMENT_ENABLED"
        ? onlineFlag
        : (
            {
              COMMISSION_PAYMENT_CARD_NUMBER: "6219861903364882",
              COMMISSION_PAYMENT_CARD_HOLDER: "RAD OBJECT QA",
              COMMISSION_PAYMENT_INSTRUCTIONS_FA: "رسید آزمایشی را ثبت کنید.",
              STOREFRONT_ORIGIN: "http://localhost:3000",
            } as Record<string, string>
          )[name],
  };
  service = new CommissionPaymentsService(
    source,
    identity as never,
    config as never,
  );
  originalFetch = globalThis.fetch;
  originalBase = process.env.ZARINPAL_BASE_URL;
  originalSandbox = process.env.ZARINPAL_SANDBOX;
  process.env.ZARINPAL_BASE_URL = "http://127.0.0.1:3333";
  process.env.ZARINPAL_SANDBOX = "true";
  delete process.env.ZARINPAL_MERCHANT_ID;
  globalThis.fetch = (async (input: string | URL | Request) => {
    gatewayCalls += 1;
    const url = String(input);
    const data = url.includes("request.json")
      ? { code: 100, authority: "AUTH-QA-1" }
      : { code: 100, ref_id: "REF-QA-1" };
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  await source.getRepository(Commission).save(
    source.getRepository(Commission).create({
      id: "RAD-PAY-QA-1",
      ownerKey: "user:customer-1",
      categoryId: null,
      lifecycle: {
        version: 1,
        phase: "deposit",
        assignedArtistId: null,
        specificationRevision: 1,
        acceptedSpecificationRevision: 1,
        quoteRevision: 1,
        acceptedQuoteRevision: 1,
        depositStatus: "pending",
        balanceStatus: "pending",
        shipmentStatus: "not_ready",
        blocked: false,
        reconciliation: [],
        revision: 3,
      },
      payload: {
        approvedSnapshot: {
          approvedAt: Date.now(),
          quote: { priceToman: 10_000, depositToman: 3_000, quoteRevision: 1 },
        },
      },
    }),
  );
});

after(async () => {
  globalThis.fetch = originalFetch;
  if (originalBase === undefined) delete process.env.ZARINPAL_BASE_URL;
  else process.env.ZARINPAL_BASE_URL = originalBase;
  if (originalSandbox === undefined) delete process.env.ZARINPAL_SANDBOX;
  else process.env.ZARINPAL_SANDBOX = originalSandbox;
  delete process.env.ZARINPAL_MERCHANT_ID;
  await source?.destroy();
  await pg?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("commission online starts fail closed for deposit and balance with no attempt or provider call", async () => {
  for (const flag of [undefined, "false", "invalid"]) {
    onlineFlag = flag;
    const summary = await service.summary(customer, "RAD-PAY-QA-1");
    assert.equal(summary.onlinePaymentEnabled, false);
    for (const kind of ["deposit", "balance"] as const) {
      await assert.rejects(
        service.start(customer, "RAD-PAY-QA-1", {
          operationId: "44a55956-467b-4b46-9e6d-d30dd97fa40e",
          expectedRevision: 3,
          kind,
          method: "zarinpal",
        }),
        /پرداخت آنلاین سفارش اختصاصی فعلاً غیرفعال است/,
      );
    }
  }
  assert.equal(await source.getRepository(CommissionPaymentAttempt).count(), 0);
  assert.equal(await source.getRepository(CommissionFinancialEvent).count(), 0);
  assert.equal(gatewayCalls, 0);

  const originalNodeEnv = process.env.NODE_ENV;
  try {
    onlineFlag = "true";
    process.env.NODE_ENV = "production";
    assert.equal(
      (await service.summary(customer, "RAD-PAY-QA-1")).onlinePaymentEnabled,
      false,
    );
    await assert.rejects(
      service.start(customer, "RAD-PAY-QA-1", {
        operationId: "44a55956-467b-4b46-9e6d-d30dd97fa40e",
        expectedRevision: 3,
        kind: "deposit",
        method: "zarinpal",
      }),
      /پرداخت آنلاین سفارش اختصاصی فعلاً غیرفعال است/,
    );
    assert.equal(gatewayCalls, 0);
  } finally {
    if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    onlineFlag = undefined;
  }
});

test("PostgreSQL serializes gateway initiation, persists authority, verifies once, and records partial refund evidence", async () => {
  onlineFlag = "true";
  const outcomes = await Promise.allSettled([
    service.start(customer, "RAD-PAY-QA-1", {
      operationId: "44a55956-467b-4b46-9e6d-d30dd97fa40e",
      expectedRevision: 3,
      kind: "deposit",
      method: "zarinpal",
    }),
    service.start(customer, "RAD-PAY-QA-1", {
      operationId: "44a55956-467b-4b46-9e6d-d30dd97fa40f",
      expectedRevision: 3,
      kind: "deposit",
      method: "zarinpal",
    }),
  ]);
  assert.equal(
    outcomes.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    outcomes.filter((result) => result.status === "rejected").length,
    1,
  );
  const started = outcomes.find(
    (result) => result.status === "fulfilled",
  ) as PromiseFulfilledResult<{
    attemptId: string;
    status: string;
    amountToman: number;
  }>;
  assert.equal(started.value.amountToman, 3_000);
  assert.equal(started.value.status, "awaiting_gateway");
  const attempt = await source
    .getRepository(CommissionPaymentAttempt)
    .findOneByOrFail({ id: started.value.attemptId });
  assert.equal(attempt.authority, "AUTH-QA-1");
  assert.equal(attempt.amountToman, 3_000);

  onlineFlag = "false";
  const beforeDisabledCallback = gatewayCalls;
  const disabledCallback = await service.gatewayCallback(
    "RAD-PAY-QA-1",
    attempt.id,
    "AUTH-QA-1",
    "OK",
  );
  assert.match(disabledCallback, /payment=verification_pending/);
  assert.equal(gatewayCalls, beforeDisabledCallback);
  assert.equal(
    await source
      .getRepository(CommissionFinancialEvent)
      .countBy({ attemptId: attempt.id }),
    0,
  );
  onlineFlag = "true";

  const callback = await service.gatewayCallback(
    "RAD-PAY-QA-1",
    attempt.id,
    "AUTH-QA-1",
    "OK",
  );
  assert.match(callback, /payment=verified/);
  await service.gatewayCallback("RAD-PAY-QA-1", attempt.id, "AUTH-QA-1", "OK");
  assert.equal(
    await source
      .getRepository(CommissionFinancialEvent)
      .countBy({ attemptId: attempt.id }),
    1,
  );
  const summary = await service.summary(customer, "RAD-PAY-QA-1");
  assert.ok(summary.financial);
  onlineFlag = "false";
  assert.match(
    await service.gatewayCallback(
      "RAD-PAY-QA-1",
      attempt.id,
      "AUTH-QA-1",
      "OK",
    ),
    /payment=verified/,
  );
  assert.equal(
    (await service.summary(customer, "RAD-PAY-QA-1")).financial
      ?.verifiedDepositToman,
    3_000,
  );
  assert.equal(summary.financial.verifiedDepositToman, 3_000);
  assert.equal(summary.financial.outstandingToman, 7_000);
  assert.equal(summary.financial.productionAllowed, true);

  const paymentEvent = await source
    .getRepository(CommissionFinancialEvent)
    .findOneByOrFail({ attemptId: attempt.id });
  const refundInput = {
    operationId: "9764cbd0-84f3-4f4f-93f3-d5d0cf158d09",
    paymentEventId: paymentEvent.id,
    amountToman: 1_000,
    reason: "QA partial refund request",
  };
  const refund = await service.requestRefund(
    finance,
    "RAD-PAY-QA-1",
    refundInput,
  );
  assert.equal(
    (await service.requestRefund(finance, "RAD-PAY-QA-1", refundInput)).id,
    refund.id,
  );
  assert.equal(refund.status, "pending");
  const attachmentId = "e862f24c-a1d4-47f8-a634-c713e6b360f2";
  await source.getRepository(CommissionAttachment).save(
    source.getRepository(CommissionAttachment).create({
      id: attachmentId,
      commissionId: "RAD-PAY-QA-1",
      ownerKey: "user:finance-1",
      purpose: "refund_evidence",
      objectKey: "qa/refund-evidence",
      fileName: "refund.png",
      mimeType: "image/png",
      sizeBytes: 64,
      mediaKind: "image",
      status: "ready",
      messageId: null,
      contentHash: "a".repeat(64),
      messageSnapshot: null,
      expiresAt: new Date(Date.now() + 60_000),
    }),
  );
  const decision = {
    operationId: "991dbf2e-cb5a-45ea-9c2a-0f02bc0e9788",
    decision: "complete" as const,
    providerReference: "QA-REFUND-1",
    completionEvidence: attachmentId,
  };
  await service.reviewRefund(finance, "RAD-PAY-QA-1", refund.id, decision);
  assert.equal(
    (await service.reviewRefund(finance, "RAD-PAY-QA-1", refund.id, decision))
      .status,
    "completed",
  );
  const afterRefund = await service.summary(customer, "RAD-PAY-QA-1");
  assert.ok(afterRefund.financial);
  assert.equal(afterRefund.financial.refundedToman, 1_000);
  assert.equal(afterRefund.financial.verifiedDepositToman, 2_000);
  assert.equal(afterRefund.financial.productionAllowed, false);
});

test("PostgreSQL payment routes enforce owner and independent finance authorization", async () => {
  const other: Actor = {
    ...customer,
    user: { ...customer.user!, id: "customer-2" },
  };
  await assert.rejects(
    () => service.summary(other, "RAD-PAY-QA-1"),
    /پیدا نشد/,
  );
  await assert.rejects(
    () =>
      service.requestRefund(customer, "RAD-PAY-QA-1", {
        operationId: "5464cbd0-84f3-4f4f-93f3-d5d0cf158d09",
        paymentEventId: "00000000-0000-4000-8000-000000000001",
        amountToman: 1,
        reason: "Unauthorized",
      }),
    /دسترسی مدیریت بازپرداخت/,
  );
});

test("PostgreSQL reconciliation records an authorized verified collection once and preserves its audit trail", async () => {
  const commissionId = "RAD-PAY-RECONCILE-QA";
  await source.getRepository(Commission).save(
    source.getRepository(Commission).create({
      id: commissionId,
      ownerKey: "user:customer-1",
      categoryId: null,
      lifecycle: {
        version: 1,
        phase: "deposit",
        assignedArtistId: null,
        specificationRevision: 1,
        acceptedSpecificationRevision: 1,
        quoteRevision: 1,
        acceptedQuoteRevision: 1,
        depositStatus: "pending",
        balanceStatus: "pending",
        shipmentStatus: "not_ready",
        blocked: false,
        reconciliation: [],
        revision: 1,
      },
      payload: {
        approvedSnapshot: {
          approvedAt: Date.now(),
          quote: { priceToman: 10_000, depositToman: 3_000, quoteRevision: 1 },
        },
      },
    }),
  );
  const attempt = await source.getRepository(CommissionPaymentAttempt).save(
    source.getRepository(CommissionPaymentAttempt).create({
      commissionId,
      customerKey: "user:customer-1",
      operationId: "b2637ef1-48f4-4f4b-8f02-d2698eab9d59",
      requestHash: "gateway-request-uncertain",
      kind: "deposit",
      method: "zarinpal",
      amountToman: 3_000,
      quoteRevision: 1,
      status: "verification_pending",
      authority: "AUTH-RECONCILE-QA",
      providerReference: null,
      providerEvidence: { requestUncertain: true },
      failureCode: "provider_verification_uncertain",
    }),
  );
  const request = {
    operationId: "c59e8611-9152-4c8f-a256-4f841ebcef40",
    expectedRevision: 1,
    decision: "confirm_payment" as const,
    providerReference: "FINANCE-RECONCILED-QA-1",
    reason: "Confirmed against isolated provider transaction record.",
  };
  const unauthorized: Actor = {
    user: {
      id: "manager-qa",
      name: "Manager",
      email: null,
      phone: null,
      role: "admin",
      adminRole: "manager",
    },
    guestId: "guest-manager",
  };
  await assert.rejects(() =>
    service.resolveAttempt(unauthorized, attempt.id, request),
  );
  const first = await service.resolveAttempt(finance, attempt.id, request);
  const retry = await service.resolveAttempt(finance, attempt.id, request);
  assert.deepEqual(retry, first);
  assert.equal(first.status, "verified");
  assert.ok(first.eventId);
  assert.equal(
    await source
      .getRepository(CommissionFinancialEvent)
      .countBy({ attemptId: attempt.id }),
    1,
  );
  const saved = await source
    .getRepository(CommissionPaymentAttempt)
    .findOneByOrFail({ id: attempt.id });
  assert.equal(saved.providerEvidence.reconciliation instanceof Array, true);
  assert.equal(
    (saved.providerEvidence.reconciliation as Array<{ actorKey: string }>)[0]
      ?.actorKey,
    "user:finance-1",
  );
  await assert.rejects(() =>
    service.resolveAttempt(finance, attempt.id, {
      ...request,
      operationId: "71e4682f-83de-496c-946e-c12067c31b3e",
    }),
  );
  const summary = await service.summary(customer, commissionId);
  assert.equal(summary.financial?.verifiedDepositToman, 3_000);
});
