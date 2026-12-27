import "reflect-metadata";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { ForbiddenException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { entities } from "../database/entities";
import { Commission } from "../database/entities/commission.entity";
import { User } from "../database/entities/user.entity";
import { AddArtistAssignment1794700000000 } from "../database/migrations/1794700000000-AddArtistAssignment";
import { CURRENT_POLICY_VERSIONS } from "../policies/const/policy-versions";
import type { Actor } from "../common/identity";
import { CommissionsService } from "../commissions/commissions.service";
import { SMS_PATTERN_KEYS } from "./const/live-patterns";
import { CommissionNotificationsService } from "./commission-notifications.service";

let source: DataSource;
let dir: string;
let notifications: CommissionNotificationsService;
let commissions: CommissionsService;
const env: Record<string, string> = {
  RAD_COMMISSION_SMS_MODE: "test",
  STOREFRONT_ORIGIN: "https://shop.example",
  RAD_ADMIN_ORIGIN: "https://admin.example",
  RAD_COMMISSION_SMS_CALLBACK_SECRET: "callback-secret-value",
  RAD_COMMISSION_SLA_RESPONSE_HOURS: "24",
  RAD_COMMISSION_SLA_REMINDER_COOLDOWN_HOURS: "24",
  RAD_COMMISSION_SMS_MAX_ATTEMPTS: "5",
};

const customer: Actor = {
  user: {
    id: "customer-1",
    name: "Customer",
    email: null,
    phone: "09120000001",
    role: "customer",
  },
  guestId: "g-c",
};
const manager: Actor = {
  user: {
    id: "manager-1",
    name: "Manager",
    email: null,
    phone: "09120000002",
    role: "admin",
    adminRole: "manager",
  },
  guestId: "g-m",
};
const finance: Actor = {
  user: {
    id: "finance-1",
    name: "Finance",
    email: null,
    phone: "09120000003",
    role: "admin",
    adminRole: "finance",
  },
  guestId: "g-f",
};
const stranger: Actor = {
  user: {
    id: "customer-2",
    name: "Other",
    email: null,
    phone: null,
    role: "customer",
  },
  guestId: "g-o",
};

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "rad-commission-sms-"));
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const value = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(value)));
    });
  });
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const pg = new EmbeddedPostgres({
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
  const runner = source.createQueryRunner();
  await runner.connect();
  await new AddArtistAssignment1794700000000().up(runner);
  await runner.release();
  const config = { get: (key: string) => env[key] };
  notifications = new CommissionNotificationsService(source, config as never);
  commissions = new CommissionsService(
    source.getRepository(Commission),
    { key: (actor: Actor) => `user:${actor.user?.id}` } as never,
    { createForOwner: async () => undefined } as never,
    undefined,
    undefined,
    notifications,
  );
  await source.getRepository(User).save([
    source.getRepository(User).create({
      id: "customer-1",
      name: "Customer",
      email: "c@example.test",
      phone: "09120000001",
      role: "customer",
      status: "active",
    }),
    source.getRepository(User).create({
      id: "artist-1",
      name: "Artist",
      email: "a@example.test",
      phone: "09120000004",
      role: "artist",
      status: "active",
    }),
    source.getRepository(User).create({
      id: "manager-1",
      name: "Manager",
      email: "m@example.test",
      phone: "09120000002",
      role: "admin",
      adminRole: "manager",
      status: "active",
    }),
    source.getRepository(User).create({
      id: "finance-1",
      name: "Finance",
      email: "f@example.test",
      phone: "09120000003",
      role: "admin",
      adminRole: "finance",
      status: "active",
    }),
  ]);
  await source.getRepository(Commission).save(
    source.getRepository(Commission).create({
      id: "commission-1",
      ownerKey: "user:customer-1",
      payload: { id: "commission-1", messages: [], quotes: [] },
      lifecycle: {
        version: 1,
        phase: "submitted",
        assignedArtistId: "artist-1",
        specificationRevision: 0,
        acceptedSpecificationRevision: null,
        quoteRevision: 0,
        acceptedQuoteRevision: null,
        depositStatus: "pending",
        balanceStatus: "pending",
        shipmentStatus: "not_ready",
        blocked: false,
        reconciliation: [],
        revision: 1,
      },
    }),
  );
  (source as DataSource & { pg?: { stop: () => Promise<void> } }).pg = pg;
});

after(async () => {
  await source?.destroy();
  await (
    source as DataSource & { pg?: { stop: () => Promise<void> } }
  )?.pg?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("a rolled-back transaction does not keep a notification", async () => {
  await assert.rejects(
    source.transaction(async (manager) => {
      await notifications.persist(manager, {
        commissionId: "missing",
        eventType: "commission.registered",
        operationId: "rollback-1",
        recipients: [
          {
            userId: "customer-1",
            role: "customer",
            templateKey: "commission.registered.customer",
          },
        ],
      });
      throw new Error("rollback");
    }),
  );
  const rows = await source.query(
    `SELECT count(*)::int AS count FROM "CommissionNotification" WHERE "dedupKey" LIKE '%rollback-1%'`,
  );
  assert.equal(rows[0].count, 0);
});

test("registration persists notifications and a provider failure does not remove the commission", async () => {
  const created = await commissions.create(customer, {
    customerName: "Customer",
    title: { fa: "سفارش", en: "Order" },
    brief: {
      concept: "cup",
      dimensions: "10cm",
      material: "clay",
      intendedUse: "tea",
      budget: "500000",
      permission: "artist may adjust",
      category: "ceramics",
    },
    acceptedPolicies: {
      custom: CURRENT_POLICY_VERSIONS.custom,
      terms: CURRENT_POLICY_VERSIONS.terms,
      privacy: CURRENT_POLICY_VERSIONS.privacy,
    },
    operationId: randomUUID(),
  });
  const rows = await source.query(
    `SELECT "templateKey","recipientRole" FROM "CommissionNotification" WHERE "commissionId"=$1 ORDER BY "templateKey"`,
    [created.id],
  );
  assert.ok(
    rows.some(
      (row: { templateKey: string }) =>
        row.templateKey === "commission.registered.customer",
    ),
  );
  assert.ok(
    rows.some(
      (row: { templateKey: string }) =>
        row.templateKey === "commission.registered.manager",
    ),
  );
  assert.equal(
    rows.filter(
      (row: { recipientRole: string }) => row.recipientRole === "manager",
    ).length,
    1,
  );
  notifications.memoryGateway.send = async () => {
    throw new Error("provider down");
  };
  try {
    await notifications.processBatch();
  } finally {
    notifications.memoryGateway.send = async (input) => {
      notifications.memoryGateway.calls.push({
        to: input.to,
        templateKey: input.templateKey,
        variables: [...input.variables],
      });
      return notifications.memoryGateway.result;
    };
  }
  const still = await source
    .getRepository(Commission)
    .findOne({ where: { id: created.id } });
  assert.ok(still);
});

test("duplicate operations and concurrent workers do not double-send", async () => {
  await source.transaction(async (manager) => {
    await notifications.persist(manager, {
      commissionId: (
        await source
          .getRepository(Commission)
          .findOneByOrFail({ id: "commission-1" })
      ).id,
      eventType: "commission.message",
      operationId: "same-message",
      aggregate: true,
      recipients: [
        {
          userId: "customer-1",
          role: "customer",
          templateKey: "commission.message.customer",
        },
      ],
    });
    await notifications.persist(manager, {
      commissionId: (
        await source
          .getRepository(Commission)
          .findOneByOrFail({ id: "commission-1" })
      ).id,
      eventType: "commission.message",
      operationId: "same-message",
      aggregate: true,
      recipients: [
        {
          userId: "customer-1",
          role: "customer",
          templateKey: "commission.message.customer",
        },
      ],
    });
  });
  const before = await source.query(
    `SELECT count(*)::int AS count FROM "CommissionNotification" WHERE "templateKey"='commission.message.customer'`,
  );
  assert.equal(before[0].count, 1);
  await Promise.all([
    notifications.processBatch({ batchSize: 50 }),
    notifications.processBatch({ batchSize: 50 }),
  ]);
  const calls = notifications.memoryGateway.calls.filter(
    (call) => call.templateKey === "commission.message.customer",
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].variables, ["commission-1"]);
});

test("transient failure schedules a retry and an expired processing lease requires reconciliation", async () => {
  const commission = await source
    .getRepository(Commission)
    .findOneByOrFail({ id: "commission-1" });
  notifications.memoryGateway.result = {
    outcome: "transient",
    category: "timeout",
  };
  await source.transaction((manager) =>
    notifications.persist(manager, {
      commissionId: commission.id,
      eventType: "commission.quote.submitted",
      operationId: "retry-1",
      recipients: [
        {
          userId: "customer-1",
          role: "customer",
          templateKey: "commission.quote.submitted",
        },
      ],
    }),
  );
  await notifications.processBatch();
  const scheduled = await source.query(
    `SELECT status FROM "CommissionNotification" WHERE "eventType"='commission.quote.submitted'`,
  );
  assert.equal(scheduled[0].status, "retry_scheduled");
  await source.query(
    `UPDATE "CommissionNotification" SET status='processing', "leaseUntil"=now() - interval '5 minutes' WHERE "eventType"='commission.quote.submitted'`,
  );
  notifications.memoryGateway.result = {
    outcome: "submitted",
    reference: "2002",
  };
  await notifications.processBatch();
  const submitted = await source.query(
    `SELECT status,"providerReference" FROM "CommissionNotification" WHERE "eventType"='commission.quote.submitted'`,
  );
  assert.equal(submitted[0].status, "reconciliation_required");
  assert.equal(submitted[0].providerReference, null);
  // A fresh operation can be sent and later confirmed by a callback.
  await source.transaction((manager) =>
    notifications.persist(manager, {
      commissionId: commission.id,
      eventType: "commission.quote.submitted",
      operationId: "fresh-quote",
      recipients: [
        {
          userId: "customer-1",
          role: "customer",
          templateKey: "commission.quote.submitted",
        },
      ],
    }),
  );
  await notifications.processBatch();
});

test("an ambiguous financial send waits for reconciliation and cannot be blindly resent", async () => {
  const commission = await source
    .getRepository(Commission)
    .findOneByOrFail({ id: "commission-1" });
  notifications.memoryGateway.result = {
    outcome: "ambiguous",
    category: "timeout",
  };
  await source.transaction((manager) =>
    notifications.persist(manager, {
      commissionId: commission.id,
      eventType: "commission_deposit_verified",
      operationId: "deposit-1",
      recipients: [
        {
          userId: "customer-1",
          role: "customer",
          templateKey: "commission.deposit.verified",
        },
      ],
    }),
  );
  await notifications.processBatch();
  const row = (
    await source.query(
      `SELECT id,status FROM "CommissionNotification" WHERE "templateKey"='commission.deposit.verified'`,
    )
  )[0] as { id: string; status: string };
  assert.equal(row.status, "reconciliation_required");
  await assert.rejects(
    notifications.retry(manager, row.id, "دوباره"),
    (error: unknown) => error instanceof ForbiddenException,
  );
  await source.query(
    `UPDATE "CommissionNotification" SET status='submitted' WHERE id=$1`,
    [row.id],
  );
  await assert.rejects(
    notifications.retry(finance, row.id, "ارسال دوباره مالی"),
    (error: unknown) => error instanceof ForbiddenException,
  );
  await assert.rejects(
    notifications.list(stranger, {}),
    (error: unknown) => error instanceof ForbiddenException,
  );
});

test("a validated callback marks delivery and a bad secret does not", async () => {
  await assert.rejects(
    notifications.markDelivered({
      secret: "wrong-secret-value",
      providerReference: "2002",
      delivered: true,
    }),
    (error: unknown) => error instanceof ForbiddenException,
  );
  await notifications.markDelivered({
    secret: "callback-secret-value",
    providerReference: "2002",
    delivered: true,
  });
  const row = await source.query(
    `SELECT status FROM "CommissionNotification" WHERE "providerReference"='2002'`,
  );
  assert.equal(row[0].status, "delivered");
  await notifications.markDelivered({
    secret: "callback-secret-value",
    providerReference: "2002",
    delivered: true,
  });
  const again = await source.query(
    `SELECT status, count(*)::int AS count FROM "CommissionNotification" WHERE "providerReference"='2002' GROUP BY status`,
  );
  assert.equal(again.length, 1);
  assert.equal(again[0].status, "delivered");
});

test("SLA reminders stop after the phase changes and do not rewrite quote expiry", async () => {
  const commission = await source
    .getRepository(Commission)
    .findOneByOrFail({ id: "commission-1" });
  const validUntil = Date.now() - 1000;
  commission.lifecycle = {
    version: 1,
    phase: "submitted",
    assignedArtistId: "artist-1",
    specificationRevision: 0,
    acceptedSpecificationRevision: null,
    quoteRevision: 0,
    acceptedQuoteRevision: null,
    depositStatus: "pending",
    balanceStatus: "pending",
    shipmentStatus: "not_ready",
    blocked: false,
    reconciliation: [],
    revision: 2,
  };
  commission.payload = {
    ...(commission.payload as object),
    quotes: [{ status: "pending", validUntil }],
  };
  await source.getRepository(Commission).save(commission);
  await source.query(
    `UPDATE "Commission" SET "createdAt"=now() - interval '25 hours' WHERE id=$1`,
    [commission.id],
  );
  const first = await notifications.evaluateSlas(Date.now());
  assert.ok(first.created >= 1);
  const second = await notifications.evaluateSlas(Date.now());
  assert.equal(second.created, 0);
  commission.lifecycle = {
    ...commission.lifecycle!,
    version: 1,
    phase: "quote",
  };
  await source.getRepository(Commission).save(commission);
  await notifications.evaluateSlas(Date.now());
  const stored = await source
    .getRepository(Commission)
    .findOneByOrFail({ id: commission.id });
  const quotes = (stored.payload as { quotes?: Array<{ validUntil?: number }> })
    .quotes;
  assert.equal(quotes?.[0]?.validUntil, validUntil);
});

test("disabled SMS mode keeps the outbox row and does not send", async () => {
  env.RAD_COMMISSION_SMS_MODE = "off";
  try {
    await source.transaction((manager) =>
      notifications.persist(manager, {
        commissionId: "commission-1",
        eventType: "commission.delay.reported",
        operationId: "mode-off",
        recipients: [
          {
            userId: "customer-1",
            role: "customer",
            templateKey: "commission.delay.reported",
          },
        ],
      }),
    );
    const processed = await notifications.processBatch();
    assert.deepEqual(processed, { processed: 0, skipped: true });
    const row = await source.query(
      `SELECT status FROM "CommissionNotification" WHERE "dedupKey" LIKE '%mode-off%'`,
    );
    assert.equal(row[0].status, "pending");
    assert.equal((await notifications.evaluateSlas()).created, 0);
  } finally {
    env.RAD_COMMISSION_SMS_MODE = "test";
  }
});

test("a permanent provider rejection is not retried and the attempt limit fails closed", async () => {
  notifications.memoryGateway.result = {
    outcome: "permanent",
    category: "provider_rejected",
  };
  await source.transaction((manager) =>
    notifications.persist(manager, {
      commissionId: "commission-1",
      eventType: "commission.delay.reported",
      operationId: "permanent-1",
      recipients: [
        {
          userId: "customer-1",
          role: "customer",
          templateKey: "commission.delay.reported",
        },
      ],
    }),
  );
  await notifications.processBatch();
  const failed = await source.query(
    `SELECT status,"errorCategory" FROM "CommissionNotification" WHERE "eventType"='commission.delay.reported'`,
  );
  assert.equal(failed[0].status, "failed");
  assert.equal(failed[0].errorCategory, "provider_rejected");

  env.RAD_COMMISSION_SMS_MAX_ATTEMPTS = "2";
  notifications.memoryGateway.result = {
    outcome: "transient",
    category: "timeout",
  };
  try {
    await source.transaction((manager) =>
      notifications.persist(manager, {
        commissionId: "commission-1",
        eventType: "commission.feedback.requested",
        operationId: "limit-1",
        recipients: [
          {
            userId: "customer-1",
            role: "customer",
            templateKey: "commission.feedback.requested",
          },
        ],
      }),
    );
    await notifications.processBatch();
    await source.query(
      `UPDATE "CommissionNotification" SET "nextAttemptAt"=now() WHERE "eventType"='commission.feedback.requested'`,
    );
    await notifications.processBatch();
    const limited = await source.query(
      `SELECT status,"attemptCount" FROM "CommissionNotification" WHERE "eventType"='commission.feedback.requested'`,
    );
    assert.equal(limited[0].status, "failed");
    assert.equal(Number(limited[0].attemptCount), 2);
  } finally {
    env.RAD_COMMISSION_SMS_MAX_ATTEMPTS = "5";
    notifications.memoryGateway.result = {
      outcome: "submitted",
      reference: "test-receipt",
    };
  }
});

test("a verified deposit stays verified when the provider later fails, and the callback key is not duplicated", async () => {
  await source.transaction(async (manager) => {
    await manager.query(
      `UPDATE "Commission" SET lifecycle = jsonb_set(lifecycle, '{depositStatus}', '"verified"') WHERE id='commission-1'`,
    );
    await notifications.persist(manager, {
      commissionId: "commission-1",
      eventType: "commission_deposit_verified",
      operationId: "gateway:attempt-1",
      recipients: [
        {
          userId: "customer-1",
          role: "customer",
          templateKey: "commission.deposit.verified",
        },
      ],
    });
    await notifications.persist(manager, {
      commissionId: "commission-1",
      eventType: "commission_deposit_verified",
      operationId: "gateway:attempt-1",
      recipients: [
        {
          userId: "customer-1",
          role: "customer",
          templateKey: "commission.deposit.verified",
        },
      ],
    });
  });
  const count = await source.query(
    `SELECT count(*)::int AS count FROM "CommissionNotification" WHERE "dedupKey" LIKE '%gateway:attempt-1%'`,
  );
  assert.equal(count[0].count, 1);
  notifications.memoryGateway.send = async () => {
    throw new Error("provider down");
  };
  try {
    await notifications.processBatch();
  } finally {
    notifications.memoryGateway.send = async (input) => {
      notifications.memoryGateway.calls.push({
        to: input.to,
        templateKey: input.templateKey,
        variables: [...input.variables],
      });
      return notifications.memoryGateway.result;
    };
  }
  const deposit = await source.query(
    `SELECT lifecycle->>'depositStatus' AS status FROM "Commission" WHERE id='commission-1'`,
  );
  assert.equal(deposit[0].status, "verified");
  const notice = await source.query(
    `SELECT status FROM "CommissionNotification" WHERE "dedupKey" LIKE '%gateway:attempt-1%'`,
  );
  assert.notEqual(notice[0].status, "delivered");
});

test("deprecated events do not queue SMS; old queued rows never send", async () => {
  const count = await source.transaction((manager) =>
    notifications.persist(manager, {
      commissionId: "commission-1",
      eventType: "internal-progress",
      operationId: "no-sms",
      recipients: [
        {
          userId: "customer-1",
          role: "customer",
          templateKey: "commission.production.progress",
        },
        {
          userId: "customer-1",
          role: "customer",
          templateKey: "commission.quote.expired",
        },
      ],
    }),
  );
  assert.equal(count, 0);
  await source.transaction((manager) =>
    notifications.persist(manager, {
      commissionId: "commission-1",
      eventType: "legacy",
      operationId: "never-send",
      recipients: [
        {
          userId: "customer-1",
          role: "customer",
          templateKey: "commission.registered.customer",
        },
      ],
    }),
  );
  await source.query(
    `UPDATE "CommissionNotification" SET "templateVersion"=1 WHERE "eventType"='legacy'`,
  );
  await notifications.processBatch();
  const [row] = await source.query(
    `SELECT status, "errorCategory" FROM "CommissionNotification" WHERE "eventType"='legacy'`,
  );
  assert.equal(row.status, "suppressed");
  assert.equal(row.errorCategory, "obsolete_sms_policy");
});

test("live mode refuses incomplete configuration and excludes pre-activation orders without contacting provider", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("No live network in QA");
  });
  env.RAD_COMMISSION_SMS_MODE = "live";
  try {
    assert.equal(notifications.liveReady(), false);
    assert.deepEqual(await notifications.processBatch(), {
      processed: 0,
      skipped: true,
    });
    env.RAD_COMMISSION_SMS_TEMPLATES = JSON.stringify(
      Object.fromEntries(
        SMS_PATTERN_KEYS.map((key, index) => [key, String(10000 + index)]),
      ),
    );
    env.RAD_COMMISSION_SMS_LIVE_FROM = new Date(Date.now() - 10).toISOString();
    env.MELIPAYAMAK_USERNAME = "fake";
    env.MELIPAYAMAK_PASSWORD = "fake";
    env.RAD_COMMISSION_SMS_MANAGER_USER_IDS = "manager-1";
    env.RAD_COMMISSION_SMS_FINANCE_USER_IDS = "finance-1";
    assert.equal(await notifications.checkLiveStaff(), true);
    await source.transaction((manager) =>
      notifications.persist(manager, {
        commissionId: "commission-1",
        eventType: "activation-cutoff",
        operationId: "legacy-qa",
        recipients: [
          {
            userId: "customer-1",
            role: "customer",
            templateKey: "commission.registered.customer",
          },
        ],
      }),
    );
    await notifications.processBatch({ batchSize: 20 });
    const [row] = await source.query(
      `SELECT status, "errorCategory" FROM "CommissionNotification" WHERE "eventType"='activation-cutoff'`,
    );
    assert.equal(row.status, "suppressed");
    assert.equal(row.errorCategory, "before_live_activation");
    assert.equal(calls.mock.callCount(), 0);
  } finally {
    env.RAD_COMMISSION_SMS_MODE = "test";
    for (const key of [
      "RAD_COMMISSION_SMS_TEMPLATES",
      "RAD_COMMISSION_SMS_LIVE_FROM",
      "MELIPAYAMAK_USERNAME",
      "MELIPAYAMAK_PASSWORD",
      "RAD_COMMISSION_SMS_MANAGER_USER_IDS",
      "RAD_COMMISSION_SMS_FINANCE_USER_IDS",
    ])
      delete env[key];
  }
});

test("staff-only destination allows a phone-less owner to receive management and finance SMS without changing customer identity", async (t) => {
  const requests: Array<{ to: string; bodyId: number; text: string }> = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({
          RetStatus: 1,
          Value: String(987654321012345678n + BigInt(requests.length)),
        }),
      );
    },
  );
  const ownerId = "owner-no-phone";
  await source.getRepository(User).save(
    source.getRepository(User).create({
      id: ownerId,
      name: "Owner",
      email: "owner@example.test",
      role: "admin",
      adminRole: "owner",
      status: "active",
      phone: null,
      verifiedPhone: null,
    }),
  );
  const patternIds = Object.fromEntries(
    SMS_PATTERN_KEYS.map((key, index) => [key, String(10000 + index)]),
  );
  const inherited = { ...env };
  Object.assign(env, {
    RAD_COMMISSION_SMS_MODE: "live",
    RAD_COMMISSION_SMS_TEMPLATES: JSON.stringify(patternIds),
    RAD_COMMISSION_SMS_LIVE_FROM: new Date(Date.now() - 10).toISOString(),
    MELIPAYAMAK_USERNAME: "fake",
    MELIPAYAMAK_PASSWORD: "fake",
    RAD_COMMISSION_SMS_MANAGER_USER_IDS: ownerId,
    RAD_COMMISSION_SMS_FINANCE_USER_IDS: ownerId,
  });
  try {
    assert.equal(await notifications.checkLiveStaff(), false);
    env.RAD_COMMISSION_SMS_STAFF_DESTINATIONS = "{wrong";
    assert.equal(await notifications.checkLiveStaff(), false);
    env.RAD_COMMISSION_SMS_STAFF_DESTINATIONS = JSON.stringify({
      "customer-1": "09120000001",
    });
    assert.equal(await notifications.checkLiveStaff(), false);
    env.RAD_COMMISSION_SMS_STAFF_DESTINATIONS = JSON.stringify({
      [ownerId]: "invalid",
    });
    assert.equal(await notifications.checkLiveStaff(), false);

    // Explicit, server-managed destination can match an existing customer's
    // contact number without violating the account-level phone unique index.
    env.RAD_COMMISSION_SMS_STAFF_DESTINATIONS = JSON.stringify({
      [ownerId]: "09120000001",
    });
    assert.equal(await notifications.checkLiveStaff(), true);
    await source
      .getRepository(User)
      .update({ id: ownerId }, { status: "invited" });
    assert.equal(await notifications.checkLiveStaff(), false);
    await source
      .getRepository(User)
      .update({ id: ownerId }, { status: "active" });

    const commissionId = "RAD-M-STAFF-QA";
    await source.getRepository(Commission).save(
      source.getRepository(Commission).create({
        id: commissionId,
        ownerKey: "user:customer-1",
        payload: { id: commissionId, messages: [], quotes: [] },
      }),
    );
    await source.transaction((manager) =>
      notifications.persist(manager, {
        commissionId,
        eventType: "staff-destination-test",
        operationId: "staff-destination-1",
        recipients: [
          {
            userId: ownerId,
            role: "manager",
            templateKey: "commission.registered.manager",
          },
          {
            userId: ownerId,
            role: "finance",
            templateKey: "commission.receipt.submitted",
          },
          {
            userId: "customer-1",
            role: "customer",
            templateKey: "commission.registered.customer",
          },
        ],
      }),
    );
    await notifications.processBatch();
    assert.equal(requests.length, 3);
    assert.deepEqual(
      requests.map((request) => request.bodyId).sort((a, b) => a - b),
      [
        Number(patternIds["registered.manager"]),
        Number(patternIds["receipt.review"]),
        Number(patternIds["registered.customer"]),
      ].sort((a, b) => a - b),
    );
    assert.ok(
      requests.every(
        (request) =>
          request.to === "09120000001" && request.text === commissionId,
      ),
    );
    const owner = await source
      .getRepository(User)
      .findOneByOrFail({ id: ownerId });
    const buyer = await source
      .getRepository(User)
      .findOneByOrFail({ id: "customer-1" });
    assert.equal(owner.phone, null);
    assert.equal(owner.verifiedPhone, null);
    assert.equal(buyer.phone, "09120000001");
    const rows = await notifications.list(manager, { commissionId });
    assert.ok(rows.items.every((row) => row.maskedPhone === "0912•••01"));
  } finally {
    for (const key of Object.keys(env)) delete env[key];
    Object.assign(env, inherited);
  }
});
