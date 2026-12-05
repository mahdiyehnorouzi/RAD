import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import type { DataSource } from "typeorm";
import { createAppDataSource } from "./data-source";
import { isLocalDatabaseUrl } from "./safe-target";
import { AddCommissionLifecycle1794600000000 } from "./migrations/1794600000000-AddCommissionLifecycle";
import { classifyLegacyCommission } from "../commissions/commission-lifecycle";

let pg: EmbeddedPostgres;
let databaseDir: string;
let dataSource: DataSource;

before(async () => {
  databaseDir = mkdtempSync(
    path.join(tmpdir(), "rad-commission-lifecycle-migration-"),
  );
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const resolved =
        typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(resolved)));
    });
  });
  pg = new EmbeddedPostgres({
    databaseDir,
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
  if (!isLocalDatabaseUrl(url))
    throw new Error("Refusing non-local migration test target.");
  dataSource = createAppDataSource({ url, synchronize: false } as never);
  await dataSource.initialize();
  await dataSource.query(`
    CREATE TABLE "Commission" (
      "id" text PRIMARY KEY,
      "ownerKey" text NOT NULL,
      "payload" jsonb NOT NULL,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )
  `);
});

after(async () => {
  await dataSource?.destroy();
  await pg?.stop();
  if (databaseDir) rmSync(databaseDir, { recursive: true, force: true });
});

test("migration maps legacy phases conservatively and down preserves original payloads", async () => {
  const original = [
    {
      id: "legacy-making",
      payload: {
        stage: "making",
        messages: [{ id: "m1" }],
        payments: [{ status: "paid" }],
        brief: { image: "private-object-key" },
      },
    },
    { id: "legacy-complete", payload: { stage: "complete", payments: [] } },
    { id: "legacy-unknown", payload: { stage: "future-stage", payments: [] } },
    { id: "legacy-malformed", payload: [] },
    {
      id: "legacy-malformed-payments",
      payload: { stage: "making", payments: { status: "paid" } },
    },
  ];
  for (const row of original) {
    await dataSource.query(
      `INSERT INTO "Commission" ("id", "ownerKey", "payload") VALUES ($1, $2, $3::jsonb)`,
      [row.id, "user:legacy-customer", JSON.stringify(row.payload)],
    );
  }

  // Hold a legacy API update open while migration obtains its table lock.
  // The write commits first and must be included in the conservative
  // migration snapshot.
  const legacyWriter = dataSource.createQueryRunner();
  await legacyWriter.connect();
  await legacyWriter.startTransaction();
  const concurrentPayload = {
    ...original[0]!.payload,
    messages: [{ id: "concurrent-pre-migration-message" }],
  };
  await legacyWriter.query(
    `UPDATE "Commission" SET "payload" = $1::jsonb WHERE "id" = 'legacy-making'`,
    [JSON.stringify(concurrentPayload)],
  );

  const migration = new AddCommissionLifecycle1794600000000();
  const runner = dataSource.createQueryRunner();
  await runner.connect();
  try {
    await runner.startTransaction();
    let migrationFinished = false;
    const migrationRun = migration.up(runner).then(() => {
      migrationFinished = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(
      migrationFinished,
      false,
      "migration DDL waits for the concurrent legacy transaction",
    );
    await legacyWriter.commitTransaction();
    await migrationRun;
    await runner.commitTransaction();
    const rows = (await runner.query(
      `SELECT "id", "payload", "lifecycle" FROM "Commission" ORDER BY "id"`,
    )) as Array<{
      id: string;
      payload: unknown;
      lifecycle: Record<string, unknown>;
    }>;
    const byId = new Map(
      rows.map(
        (row: {
          id: string;
          payload: unknown;
          lifecycle: Record<string, unknown>;
        }) => [row.id, row],
      ),
    );
    const making = byId.get("legacy-making")!;
    assert.deepEqual(making.payload, concurrentPayload);
    assert.equal(making.lifecycle.phase, "making");
    assert.equal(making.lifecycle.assignedArtistId, null);
    assert.equal(making.lifecycle.depositStatus, "pending");
    assert.equal(making.lifecycle.balanceStatus, "pending");
    assert.equal(making.lifecycle.shipmentStatus, "not_ready");
    assert.equal(making.lifecycle.blocked, true);
    assert.ok(
      (making.lifecycle.reconciliation as string[]).includes(
        "payment_evidence_required",
      ),
    );
    assert.ok(
      (making.lifecycle.reconciliation as string[]).includes(
        "legacy_payments_require_reconciliation",
      ),
    );
    assert.equal(byId.get("legacy-complete")!.lifecycle.phase, "fulfillment");
    assert.ok(
      (
        byId.get("legacy-complete")!.lifecycle.reconciliation as string[]
      ).includes("delivery_evidence_required"),
    );
    assert.ok(
      (
        byId.get("legacy-unknown")!.lifecycle.reconciliation as string[]
      ).includes("unknown_legacy_stage"),
    );
    assert.ok(
      (
        byId.get("legacy-malformed")!.lifecycle.reconciliation as string[]
      ).includes("unknown_legacy_stage"),
    );
    assert.ok(
      (
        byId.get("legacy-malformed-payments")!.lifecycle
          .reconciliation as string[]
      ).includes("payment_evidence_required"),
    );

    await assert.rejects(
      () =>
        dataSource.query(
          `UPDATE "Commission" SET "payload" = jsonb_set("payload", '{stage}', '"complete"') WHERE "id" = 'legacy-making'`,
        ),
      (error: { driverError?: { code?: string } }) =>
        error.driverError?.code === "55000",
      "legacy process is quiesced on normalized rows during release switch",
    );
    const afterRejectedLegacyWrite = await dataSource.query(
      `SELECT "payload" FROM "Commission" WHERE "id" = 'legacy-making'`,
    );
    assert.deepEqual(afterRejectedLegacyWrite[0]!.payload, concurrentPayload);

    // A commission created by the still-running old process is classified
    // at INSERT time and remains blocked; its legacy paid flag is preserved
    // as untrusted history. Subsequent old-version payload writes are held.
    const duringSwitch = {
      id: "legacy-created-during-switch",
      payload: {
        stage: "design_submitted",
        payments: [{ status: "paid" }],
      },
    };
    await dataSource.query(
      `INSERT INTO "Commission" ("id", "ownerKey", "payload") VALUES ($1, $2, $3::jsonb)`,
      [
        duringSwitch.id,
        "user:during-switch",
        JSON.stringify(duringSwitch.payload),
      ],
    );
    const legacyCreatedRow = await dataSource.query(
      `SELECT "lifecycle", "payload" FROM "Commission" WHERE "id" = $1`,
      [duringSwitch.id],
    );
    assert.equal(legacyCreatedRow[0]!.lifecycle.blocked, true);
    assert.equal(legacyCreatedRow[0]!.lifecycle.depositStatus, "pending");
    await assert.rejects(
      () =>
        dataSource.query(
          `UPDATE "Commission" SET "payload" = jsonb_set("payload", '{stage}', '"making"') WHERE "id" = $1`,
          [duringSwitch.id],
        ),
      (error: { driverError?: { code?: string } }) =>
        error.driverError?.code === "55000",
    );
    assert.equal(legacyCreatedRow[0]!.payload.stage, "design_submitted");
    assert.equal(legacyCreatedRow[0]!.payload.payments[0].status, "paid");
    const classifiedNewCommission = classifyLegacyCommission(
      legacyCreatedRow[0]!.payload,
    ).lifecycle;
    assert.equal(classifiedNewCommission.blocked, true);
    assert.equal(classifiedNewCommission.depositStatus, "pending");

    // Lifecycle-aware API writes opt in transaction-locally. A setting from
    // this transaction cannot leak into a later request/connection.
    const lifecycleWriter = dataSource.createQueryRunner();
    await lifecycleWriter.connect();
    await lifecycleWriter.startTransaction();
    await lifecycleWriter.query(
      "SELECT set_config('rad.commission_lifecycle_writer', 'v1', true)",
    );
    await lifecycleWriter.query(
      `UPDATE "Commission" SET "payload" = jsonb_set("payload", '{title}', '{"fa":"به‌روزرسانی","en":"Updated"}'::jsonb) WHERE "id" = 'legacy-making'`,
    );
    await lifecycleWriter.commitTransaction();
    await lifecycleWriter.release();

    await runner.startTransaction();
    await migration.down(runner);
    const restored = await runner.query(
      `SELECT "id", "payload" FROM "Commission" ORDER BY "id"`,
    );
    assert.equal(restored.length, original.length + 1);
    assert.equal(
      restored.find((row: { id: string }) => row.id === "legacy-making")!
        .payload.stage,
      "making",
    );
    assert.equal(
      restored.find((row: { id: string }) => row.id === duringSwitch.id)!
        .payload.payments[0].status,
      "paid",
    );
    const table = await runner.query(
      `SELECT to_regclass('"CommissionCommandReceipt"') AS name`,
    );
    assert.equal(table[0].name, null);
    const evidence = await runner.query(
      `SELECT to_regclass('"CommissionPaymentEvidence"') AS name`,
    );
    assert.equal(evidence[0].name, null);
    await runner.commitTransaction();
    await dataSource.query(
      `UPDATE "Commission" SET "payload" = jsonb_set("payload", '{stage}', '"complete"') WHERE "id" = 'legacy-making'`,
    );
    const oldApiAfterRollback = await dataSource.query(
      `SELECT "payload" FROM "Commission" WHERE "id" = 'legacy-making'`,
    );
    assert.equal(oldApiAfterRollback[0]!.payload.stage, "complete");

    // A retry can reapply the migration, but rollback must refuse once
    // durable command/audit records have been created.
    await runner.startTransaction();
    await migration.up(runner);
    await runner.commitTransaction();
    await dataSource.query(
      `INSERT INTO "CommissionCommandReceipt" ("commissionId", "operationId", "actorKey", "requestHash", "command", "result") VALUES ('legacy-making', 'ba83f0d7-d76a-4f2e-872a-7ac32357bc27', 'user:manager', 'hash', '{"type":"assign"}', '{}')`,
    );
    await runner.startTransaction();
    await assert.rejects(
      () => migration.down(runner),
      /rollback refused: command or financial audit records exist/,
    );
    await runner.rollbackTransaction();
    const retainedCommand = await dataSource.query(
      `SELECT count(*)::int AS count FROM "CommissionCommandReceipt"`,
    );
    assert.equal(retainedCommand[0]!.count, 1);
    const retainedLifecycle = await dataSource.query(
      `SELECT "lifecycle"->>'phase' AS phase FROM "Commission" WHERE "id" = 'legacy-making'`,
    );
    assert.equal(retainedLifecycle[0]!.phase, "fulfillment");
  } finally {
    if (!legacyWriter.isReleased) {
      if (legacyWriter.isTransactionActive)
        await legacyWriter.rollbackTransaction();
      await legacyWriter.release();
    }
    await runner.release();
  }
});
