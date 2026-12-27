import "reflect-metadata";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import EmbeddedPostgres from "embedded-postgres";
import { DataSource } from "typeorm";
import { HttpException } from "@nestjs/common";
import { Category } from "../database/entities/category.entity";
import { Commission } from "../database/entities/commission.entity";
import { CommissionAmendment } from "../database/entities/commission-amendment.entity";
import { CommissionAttachment } from "../database/entities/commission-attachment.entity";
import { CommissionCase } from "../database/entities/commission-case.entity";
import { CommissionCommandReceipt } from "../database/entities/commission-command-receipt.entity";
import { CommissionFinancialEvent } from "../database/entities/commission-financial-event.entity";
import { CommissionPaymentAttempt } from "../database/entities/commission-payment-attempt.entity";
import { CommissionPaymentEvidence } from "../database/entities/commission-payment-evidence.entity";
import { CommissionProductionEvent } from "../database/entities/commission-production-event.entity";
import { CommissionProductionState } from "../database/entities/commission-production-state.entity";
import { CommissionProductionTemplate } from "../database/entities/commission-production-template.entity";
import { CustomerAddress } from "../database/entities/customer-address.entity";
import { DamageReport } from "../database/entities/damage-report.entity";
import { entities } from "../database/entities";
import { User } from "../database/entities/user.entity";
import type { CommissionLifecycle, CommissionPhase } from "@rad/types";
import type { Actor } from "../common/identity";
import { CommissionPaymentsService } from "./commission-payments.service";
import { CommissionProductionService } from "./commission-production.service";

let pg: EmbeddedPostgres;
let dir: string;
let source: DataSource;
let service: CommissionProductionService;
let payments: CommissionPaymentsService;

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
const otherCustomer: Actor = {
  user: {
    id: "customer-2",
    name: "Other",
    email: null,
    phone: null,
    role: "customer",
  },
  guestId: "guest-o",
};
const artist: Actor = {
  user: {
    id: "artist-1",
    name: "Artist",
    email: null,
    phone: null,
    role: "artist",
  },
  guestId: "guest-a",
};
const former: Actor = {
  user: {
    id: "artist-former",
    name: "Former",
    email: null,
    phone: null,
    role: "artist",
  },
  guestId: "guest-f",
};
const manager: Actor = {
  user: {
    id: "manager-1",
    name: "Manager",
    email: null,
    phone: null,
    role: "admin",
    adminRole: "manager",
  },
  guestId: "guest-m",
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
  guestId: "guest-fi",
};
const editor: Actor = {
  user: {
    id: "editor-1",
    name: "Editor",
    email: null,
    phone: null,
    role: "admin",
    adminRole: "editor",
  },
  guestId: "guest-e",
};

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "rad-commission-production-"));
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
  source = new DataSource({
    type: "postgres",
    url: `postgresql://rad:rad@127.0.0.1:${port}/rad_test`,
    entities: [...entities],
    synchronize: true,
    logging: false,
  });
  await source.initialize();
  const identity = {
    key: (actor: Actor) => `user:${actor.user?.id ?? "none"}`,
  };
  const notices = {
    createCommissionFinancialEvent: async () => undefined,
    createForOwner: async () => ({ notices: [], unread: 0 }),
  };
  service = new CommissionProductionService(
    source,
    identity as never,
    notices as never,
  );
  payments = new CommissionPaymentsService(
    source,
    identity as never,
    { get: () => "" } as never,
    notices as never,
  );
  await source.getRepository(User).save(
    source.getRepository(User).create({
      id: "customer-1",
      name: "Customer",
      email: "customer@example.test",
      phone: null,
      role: "customer",
      status: "active",
    }),
  );
  await source.getRepository(Category).save(
    source.getRepository(Category).create({
      id: "cat-ceramic",
      slug: "ceramics",
      name: { fa: "سفال و سرامیک", en: "Ceramics" },
      active: true,
      sortOrder: 0,
      parentId: null,
    }),
  );
});

after(async () => {
  await source?.destroy();
  await pg?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function lifecycle(
  phase: CommissionPhase = "deposit",
  revision = 4,
): CommissionLifecycle {
  return {
    version: 1 as const,
    phase,
    assignedArtistId: "artist-1",
    specificationRevision: 1,
    acceptedSpecificationRevision: 1,
    quoteRevision: 1,
    acceptedQuoteRevision: 1,
    depositStatus: "pending" as const,
    balanceStatus: "pending" as const,
    shipmentStatus: "not_ready" as const,
    blocked: false,
    reconciliation: [] as string[],
    revision,
  };
}

async function commission(
  id: string,
  categoryId: string | null = "cat-ceramic",
) {
  await source.getRepository(Commission).save(
    source.getRepository(Commission).create({
      id,
      ownerKey: "user:customer-1",
      categoryId,
      lifecycle: lifecycle(),
      payload: {
        approvedSnapshot: {
          approvedAt: Date.now(),
          quote: {
            priceToman: 10_000,
            depositToman: 4_000,
            quoteRevision: 1,
            productionDays: 21,
            deliveryWindow: "سه هفته",
            shippingTerms: "پست",
            shippingAmount: 0,
          },
        },
      },
    }),
  );
}

async function deposit(id: string) {
  await source.getRepository(CommissionFinancialEvent).save(
    source.getRepository(CommissionFinancialEvent).create({
      commissionId: id,
      eventType: "payment_verified",
      kind: "deposit",
      amountToman: 4_000,
      idempotencyKey: `deposit:${id}`,
      actorKey: "user:finance-1",
      providerReference: `ref:${id}`,
      details: {},
    }),
  );
}

async function photo(id: string) {
  const row = await source.getRepository(CommissionAttachment).save(
    source.getRepository(CommissionAttachment).create({
      commissionId: id,
      ownerKey: "user:artist-1",
      purpose: "production_media",
      objectKey: `obj-${randomUUID()}`,
      fileName: "finished.png",
      mimeType: "image/png",
      sizeBytes: 1200,
      mediaKind: "image",
      status: "ready",
      messageId: null,
      contentHash: null,
      messageSnapshot: null,
      expiresAt: new Date(Date.now() + 86_400_000),
    }),
  );
  return row.id;
}

async function run(
  actor: Actor,
  id: string,
  type: string,
  data: Record<string, unknown> = {},
  operationId = randomUUID(),
) {
  const view = await service.view(manager, id);
  return service.execute(actor, id, {
    operationId,
    expectedRevision: view.revision,
    command: { type, ...data } as never,
  });
}

test("verified deposit, templates, amendments, reveal, shipment, and completion", async () => {
  const id = "RAD-PROD-1";
  await commission(id);
  await assert.rejects(
    () => run(artist, id, "start_production"),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 409);
      return true;
    },
  );
  await assert.rejects(
    () => run(finance, id, "start_production"),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 403);
      return true;
    },
  );
  await assert.rejects(
    () => service.view(editor, id),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 404);
      return true;
    },
  );
  await assert.rejects(
    () => service.view(otherCustomer, id),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 404);
      return true;
    },
  );
  await deposit(id);
  await run(artist, id, "start_production");
  const started = await service.view(customer, id);
  assert.equal(started.phase, "making");
  assert.equal(started.templateKey, "ceramic");
  assert.equal(started.stages.length, 8);
  assert.equal(started.stages[0]?.state, "current");
  assert.equal(started.stages[1]?.state, "upcoming");
  assert.ok(started.originalEstimatedCompletionAt);
  const original = started.originalEstimatedCompletionAt;
  await source
    .getRepository(CommissionProductionTemplate)
    .update(
      { key: "ceramic" },
      { stages: [{ id: "changed", label: { fa: "تغییر", en: "Changed" } }] },
    );
  assert.equal((await service.view(customer, id)).stages[0]?.id, "materials");

  await assert.rejects(
    () =>
      run(artist, id, "record_progress", {
        stageId: "glazing",
        description: "زود",
        visibility: "customer",
      }),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 409);
      return true;
    },
  );
  const progressOp = randomUUID();
  await run(
    artist,
    id,
    "record_progress",
    {
      stageId: "materials",
      description: "یادداشت داخلی کارگاه",
      visibility: "internal",
      attachmentIds: [],
    },
    progressOp,
  );
  const afterDuplicate = await run(
    artist,
    id,
    "record_progress",
    {
      stageId: "materials",
      description: "یادداشت داخلی کارگاه",
      visibility: "internal",
      attachmentIds: [],
    },
    progressOp,
  );
  assert.equal(
    afterDuplicate.revision,
    (await service.view(artist, id)).revision,
  );
  assert.equal((await service.view(customer, id)).updates.length, 0);
  assert.equal((await service.view(artist, id)).updates.length, 1);

  const revision = (await service.view(manager, id)).revision;
  const raced = await Promise.allSettled([
    service.execute(artist, id, {
      operationId: randomUUID(),
      expectedRevision: revision,
      command: {
        type: "record_progress",
        stageId: "materials",
        description: "همزمان الف",
        visibility: "customer",
        attachmentIds: [],
      },
    }),
    service.execute(artist, id, {
      operationId: randomUUID(),
      expectedRevision: revision,
      command: {
        type: "record_progress",
        stageId: "materials",
        description: "همزمان ب",
        visibility: "customer",
        attachmentIds: [],
      },
    }),
  ]);
  assert.equal(raced.filter((item) => item.status === "fulfilled").length, 1);
  assert.equal(raced.filter((item) => item.status === "rejected").length, 1);

  await source.query(
    `UPDATE "Commission" SET lifecycle = jsonb_set(jsonb_set(lifecycle, '{assignedArtistId}', '"artist-former"'), '{revision}', to_jsonb((lifecycle->>'revision')::int + 1)) WHERE id = $1`,
    [id],
  );
  await assert.rejects(
    () =>
      run(artist, id, "record_progress", {
        stageId: "materials",
        description: "بعد از واگذاری",
        visibility: "customer",
      }),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 403);
      return true;
    },
  );
  await source.query(
    `UPDATE "Commission" SET lifecycle = jsonb_set(jsonb_set(lifecycle, '{assignedArtistId}', '"artist-1"'), '{revision}', to_jsonb((lifecycle->>'revision')::int + 1)) WHERE id = $1`,
    [id],
  );

  await run(artist, id, "report_delay", {
    reason: "خشک شدن طولانی‌تر شد",
    explanation: "تاریخ قبلی حفظ می‌شود و تاریخ تازه پیشنهاد شده است.",
    proposedCompletionAt: Date.now() + 40 * 86_400_000,
  });
  const delayed = await service.view(customer, id);
  assert.equal(delayed.originalEstimatedCompletionAt, original);
  assert.notEqual(delayed.estimatedCompletionAt, original);
  assert.equal(delayed.scheduleRevisions.length, 1);

  await run(artist, id, "propose_amendment", {
    summary: "لعاب تیره‌تر",
    specificationFields: { glaze: "dark" },
    proposedTotalToman: 12_000,
  });
  const proposed = (await service.view(customer, id)).amendments.at(-1)!;
  await run(customer, id, "decide_amendment", {
    amendmentId: proposed.id,
    decision: "reject",
  });
  await run(artist, id, "propose_amendment", {
    summary: "لعاب میانه",
    specificationFields: { glaze: "mid" },
    proposedTotalToman: 11_000,
  });
  await assert.rejects(
    () =>
      run(customer, id, "decide_amendment", {
        amendmentId: proposed.id,
        decision: "accept",
      }),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 409);
      return true;
    },
  );
  const latest = (await service.view(customer, id)).amendments.find(
    (item) => item.status === "proposed",
  )!;
  await run(customer, id, "decide_amendment", {
    amendmentId: latest.id,
    decision: "accept",
  });
  const amended = await service.view(customer, id);
  assert.equal(amended.outstandingToman, 7_000);
  assert.equal(amended.totalToman, 10_000);
  const snapshot = await source
    .getRepository(Commission)
    .findOneByOrFail({ id });
  assert.equal(
    (
      snapshot.payload as {
        approvedSnapshot: { quote: { priceToman: number } };
      }
    ).approvedSnapshot.quote.priceToman,
    10_000,
  );

  const current = amended.stages.find((stage) => stage.state === "current")!;
  await run(artist, id, "report_failure", {
    reason: "ترک بعد از خشک شدن",
    proposedResolution: "ساخت دوباره بدون لغو یا بازپرداخت خودکار",
    remake: true,
    suspend: true,
  });
  const paused = await service.view(customer, id);
  assert.equal(paused.phase, "making");
  assert.equal(paused.queueBucket, "requires_manager");
  const failure = paused.cases.find((item) => item.kind === "remake")!;
  await run(manager, id, "manage_case", {
    caseId: failure.id,
    action: "resume",
    note: "ساخت ادامه پیدا می‌کند.",
  });

  let view = await service.view(artist, id);
  while (view.stages.some((stage) => stage.state === "upcoming")) {
    const stage = view.stages.find((item) => item.state === "current");
    if (!stage) break;
    await run(artist, id, "record_progress", {
      stageId: stage.id,
      description: `مرحله ${stage.label.fa}`,
      visibility: "customer",
      advance: true,
    });
    view = await service.view(artist, id);
  }
  await assert.rejects(
    () =>
      run(artist, id, "confirm_quality", {
        notes: "بدون عکس",
        matchesSpecification: true,
        attachmentIds: [],
      }),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 400);
      return true;
    },
  );
  await run(artist, id, "confirm_quality", {
    notes: "اثر با توافق هم‌خوان است.",
    matchesSpecification: true,
    attachmentIds: [await photo(id)],
  });
  await assert.rejects(
    () =>
      run(artist, id, "reveal_artwork", {
        description: "بدون تصویر",
        attachmentIds: [],
      }),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 400);
      return true;
    },
  );
  await run(artist, id, "reveal_artwork", {
    description: "اثر نهایی آماده است.",
    attachmentIds: [await photo(id)],
    measurements: "۱۲ در ۸",
    care: "دور از ضربه",
  });
  assert.equal((await service.view(customer, id)).phase, "balance");
  assert.equal((await service.view(customer, id)).reveals.length, 1);
  assert.equal(
    (await service.view(customer, id)).milestone.basis,
    "configured_milestones",
  );

  await run(customer, id, "open_case", {
    kind: "discrepancy",
    reason: "لعاب با توافق فرق دارد",
    description: "رنگ تیره‌تر از نمونه پذیرفته‌شده است.",
    attachmentIds: [await photo(id)],
  });
  const blockedRevision = (await service.view(customer, id)).revision;
  await assert.rejects(
    () =>
      payments.requestSettlement(customer, id, randomUUID(), blockedRevision),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 409);
      return true;
    },
  );
  const discrepancy = (await service.view(manager, id)).cases.find(
    (item) => item.kind === "discrepancy",
  )!;
  await run(manager, id, "manage_case", {
    caseId: discrepancy.id,
    action: "resolve",
    note: "اختلاف بررسی و بسته شد.",
  });
  const settlement = (await payments.requestSettlement(
    artist,
    id,
    randomUUID(),
    (await service.view(customer, id)).revision,
  )) as { requested: boolean };
  assert.equal(settlement.requested, true);

  await source.getRepository(CustomerAddress).save(
    source.getRepository(CustomerAddress).create({
      id: "addr-1",
      userId: "customer-1",
      recipientName: "گیرنده",
      phone: "09120000000",
      provinceId: "teh",
      cityId: "teh-1",
      provinceLabel: "تهران",
      cityLabel: "تهران",
      address: "خیابان آزمایش ۱",
      postalCode: "1234567890",
      isDefault: true,
    }),
  );
  await run(customer, id, "confirm_address", {
    addressId: "addr-1",
    instructions: "زنگ واحد ۲",
  });
  await source
    .getRepository(CustomerAddress)
    .update({ id: "addr-1" }, { address: "خیابان عوض‌شده" });
  assert.equal(
    (await service.view(customer, id)).address?.address,
    "خیابان آزمایش ۱",
  );
  await assert.rejects(() =>
    run(otherCustomer, id, "confirm_address", { addressId: "addr-1" }),
  );
  await assert.rejects(() =>
    run(artist, id, "complete_packaging", { notes: "زود" }),
  );
  await source.getRepository(CommissionFinancialEvent).save(
    source.getRepository(CommissionFinancialEvent).create({
      commissionId: id,
      eventType: "payment_verified",
      kind: "balance",
      amountToman: 7_000,
      idempotencyKey: `balance:${id}`,
      actorKey: "user:finance-1",
      providerReference: `balance-ref:${id}`,
      details: {},
    }),
  );
  const evidence = await source.getRepository(CommissionPaymentEvidence).save(
    source.getRepository(CommissionPaymentEvidence).create({
      commissionId: id,
      operationId: randomUUID(),
      submittedBy: "user:customer-1",
      requestHash: "hash",
      kind: "balance",
      amountToman: 7_000,
      quoteRevision: 1,
      receiptImage: "private",
      receiptHash: `hash-${id}`,
      status: "pending_review",
    }),
  );
  await assert.rejects(() =>
    run(artist, id, "complete_packaging", { notes: "رسید باز است" }),
  );
  await source
    .getRepository(CommissionPaymentEvidence)
    .delete({ id: evidence.id });
  await run(artist, id, "complete_packaging", { notes: "بسته شد" });
  await assert.rejects(() =>
    run(artist, id, "dispatch", {
      methodId: "agreed_post",
      carrierName: "پست",
      trackingNumber: "12",
    }),
  );
  await run(customer, id, "open_case", {
    kind: "dispute",
    reason: "ارسال را نگه دارید",
    description: "قبل از ارسال باید اختلاف بسته شود.",
  });
  await assert.rejects(() =>
    run(artist, id, "dispatch", { methodId: "studio_handoff" }),
  );
  const dispute = (await service.view(manager, id)).cases.find(
    (item) => item.kind === "dispute" && item.status !== "resolved",
  )!;
  await run(manager, id, "manage_case", {
    caseId: dispute.id,
    action: "resolve",
    note: "ارسال مجاز است.",
  });
  const dispatched = await run(artist, id, "dispatch", {
    methodId: "studio_handoff",
  });
  assert.equal(dispatched.phase, "fulfillment");
  assert.equal(dispatched.shipmentStatus, "dispatched");
  await assert.rejects(() =>
    run(artist, id, "dispatch", { methodId: "studio_handoff" }),
  );
  assert.notEqual((await service.view(customer, id)).phase, "delivered");

  await assert.rejects(() =>
    run(otherCustomer, id, "confirm_delivery", {
      mode: "customer",
      note: "مال من نیست",
    }),
  );
  await run(customer, id, "confirm_delivery", {
    mode: "customer",
    note: "اثر را سالم دریافت کردم.",
  });
  assert.equal((await service.view(customer, id)).phase, "fulfillment");
  await run(customer, id, "report_damage", {
    description: "لبه کار در حمل آسیب دیده است.",
    attachmentIds: [await photo(id)],
  });
  const damage = await source
    .getRepository(DamageReport)
    .findOneByOrFail({ commissionId: id });
  assert.equal(damage.orderId, null);
  await assert.rejects(() => run(manager, id, "complete_commission"));
  const damageCase = (await service.view(manager, id)).cases.find(
    (item) => item.kind === "damage",
  )!;
  await run(manager, id, "manage_case", {
    caseId: damageCase.id,
    action: "resolve",
    note: "آسیب بررسی شد و مانع تکمیل برداشته شد.",
  });
  const before = await source.query(
    `SELECT count(*)::int AS count FROM "Commission" WHERE lifecycle->>'assignedArtistId' = 'artist-1' AND COALESCE(lifecycle->>'phase','') NOT IN ('delivered','declined','cancelled')`,
  );
  assert.equal(Number(before[0].count), 1);
  await run(manager, id, "complete_commission");
  const after = await source.query(
    `SELECT count(*)::int AS count FROM "Commission" WHERE lifecycle->>'assignedArtistId' = 'artist-1' AND COALESCE(lifecycle->>'phase','') NOT IN ('delivered','declined','cancelled')`,
  );
  assert.equal(Number(after[0].count), 0);
  const completedRevision = (await service.view(customer, id)).revision;
  await assert.rejects(() => run(manager, id, "complete_commission"));
  assert.equal((await service.view(customer, id)).revision, completedRevision);
  assert.equal((await service.view(customer, id)).phase, "delivered");
  const feedbackOp = randomUUID();
  await run(
    customer,
    id,
    "submit_feedback",
    { rating: 5, comment: "اثر همان توافق بود." },
    feedbackOp,
  );
  await run(
    customer,
    id,
    "submit_feedback",
    { rating: 5, comment: "اثر همان توافق بود." },
    feedbackOp,
  );
  assert.equal(
    await source
      .getRepository(CommissionProductionEvent)
      .count({ where: { commissionId: id, kind: "feedback" } }),
    1,
  );
  assert.equal(current.id, "materials");
});

test("production cannot start while reconciliation blocks the commission", async () => {
  const id = "RAD-PROD-BLOCK";
  await commission(id, null);
  await deposit(id);
  await source.query(
    `UPDATE "Commission" SET lifecycle = jsonb_set(jsonb_set(lifecycle, '{blocked}', 'true'), '{reconciliation}', '["payment_evidence_required"]') WHERE id = $1`,
    [id],
  );
  await assert.rejects(
    () => run(artist, id, "start_production"),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 409);
      return true;
    },
  );
});

test("missing production is not legacy eligibility and cannot bypass reveal or shipping", async () => {
  const requiredId = "RAD-PROD-REQUIRED";
  await commission(requiredId);
  await source.query(
    `UPDATE "Commission" SET lifecycle = jsonb_set(jsonb_set(lifecycle, '{productionContract}', '"required"'), '{phase}', '"balance"') WHERE id = $1`,
    [requiredId],
  );
  await source.getRepository(CommissionPaymentEvidence).save(
    source.getRepository(CommissionPaymentEvidence).create({
      commissionId: requiredId,
      operationId: randomUUID(),
      submittedBy: "user:customer-1",
      requestHash: "pending-only",
      kind: "deposit",
      amountToman: 4_000,
      quoteRevision: 1,
      receiptImage: "private",
      receiptHash: `pending-${requiredId}`,
      status: "pending_review",
    }),
  );
  await assert.rejects(
    () => run(artist, requiredId, "start_production"),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 409);
      return true;
    },
  );
  await deposit(requiredId);
  const revision = (await service.view(customer, requiredId)).revision;
  await assert.rejects(
    () =>
      payments.requestSettlement(customer, requiredId, randomUUID(), revision),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 409);
      return true;
    },
  );
  await source.query(
    `UPDATE "Commission" SET lifecycle = jsonb_set(lifecycle, '{phase}', '"deposit"') WHERE id = $1`,
    [requiredId],
  );
  await run(artist, requiredId, "start_production");
  const started = (await service.view(customer, requiredId)).revision;
  await source.query(
    `UPDATE "Commission" SET lifecycle = jsonb_set(lifecycle, '{phase}', '"balance"') WHERE id = $1`,
    [requiredId],
  );
  await assert.rejects(
    () =>
      payments.requestSettlement(customer, requiredId, randomUUID(), started),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 409);
      return true;
    },
  );
  await source.query(
    `DELETE FROM "CommissionProductionEvent" WHERE "commissionId" = $1`,
    [requiredId],
  );
  await source.query(
    `DELETE FROM "CommissionProductionState" WHERE "commissionId" = $1`,
    [requiredId],
  );
  const deleted = (await service.view(customer, requiredId)).revision;
  await assert.rejects(
    () =>
      payments.requestSettlement(customer, requiredId, randomUUID(), deleted),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 409);
      return true;
    },
  );
  await assert.rejects(
    () =>
      run(artist, requiredId, "complete_packaging", { notes: "بدون تولید" }),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 409);
      return true;
    },
  );
  await assert.rejects(
    () => run(artist, requiredId, "dispatch", { methodId: "studio_handoff" }),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 409);
      return true;
    },
  );

  const legacyId = "RAD-PROD-LEGACY";
  await commission(legacyId);
  await source.query(
    `UPDATE "Commission" SET lifecycle = jsonb_set(jsonb_set(lifecycle, '{productionContract}', '"legacy"'), '{phase}', '"balance"') WHERE id = $1`,
    [legacyId],
  );
  await deposit(legacyId);
  const legacy = (await payments.requestSettlement(
    customer,
    legacyId,
    randomUUID(),
    (await service.view(customer, legacyId)).revision,
  )) as { requested: boolean };
  assert.equal(legacy.requested, true);
  await assert.rejects(
    () => run(artist, legacyId, "dispatch", { methodId: "studio_handoff" }),
    (error: unknown) => {
      assert.equal((error as HttpException).getStatus(), 409);
      return true;
    },
  );
});
