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

  const migration = new AddCommissionLifecycle1794600000000();
  const runner = dataSource.createQueryRunner();
  await runner.connect();
  try {
    await migration.up(runner);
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
    assert.deepEqual(making.payload, original[0]!.payload);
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

    await migration.down(runner);
    const restored = await runner.query(
      `SELECT "id", "payload" FROM "Commission" ORDER BY "id"`,
    );
    assert.deepEqual(
      restored.map((row: { id: string; payload: unknown }) => row),
      [...original]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((row) => ({ id: row.id, payload: row.payload })),
    );
    const table = await runner.query(
      `SELECT to_regclass('"CommissionCommandReceipt"') AS name`,
    );
    assert.equal(table[0].name, null);
  } finally {
    await runner.release();
  }
});
