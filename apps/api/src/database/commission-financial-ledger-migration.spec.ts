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
import { AddCommissionFinancialLedger1794900000000 } from "./migrations/1794900000000-AddCommissionFinancialLedger";

let pg: EmbeddedPostgres;
let dir: string;
let source: DataSource;

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "rad-commission-ledger-migration-"));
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
  if (!isLocalDatabaseUrl(url))
    throw new Error("Refusing non-local financial migration target.");
  source = createAppDataSource({ url, synchronize: false } as never);
  await source.initialize();
  await source.query(
    `CREATE TABLE "Commission" (id text PRIMARY KEY, "ownerKey" text NOT NULL, payload jsonb NOT NULL, lifecycle jsonb, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now())`,
  );
  await source.query(
    `CREATE TABLE "CommissionAttachment" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "commissionId" text NOT NULL REFERENCES "Commission"(id), "ownerKey" text NOT NULL, "objectKey" text NOT NULL, "fileName" text NOT NULL, "mimeType" text NOT NULL, "sizeBytes" integer NOT NULL, "mediaKind" text NOT NULL, status text NOT NULL DEFAULT 'pending', "messageId" text, "messageSnapshot" jsonb, "expiresAt" timestamptz NOT NULL, "createdAt" timestamptz NOT NULL DEFAULT now())`,
  );
  await source.query(
    `CREATE TABLE "CommissionPaymentEvidence" (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "commissionId" text NOT NULL REFERENCES "Commission"(id), "operationId" uuid NOT NULL, "submittedBy" text NOT NULL, "requestHash" text NOT NULL, kind text NOT NULL, "amountToman" integer NOT NULL, "quoteRevision" integer NOT NULL, "receiptImage" text NOT NULL, "receiptHash" text NOT NULL, status text NOT NULL DEFAULT 'pending_review', audit jsonb NOT NULL DEFAULT '[]', "reviewedBy" text, "reviewedAt" timestamptz, "rejectionReason" jsonb, "submittedAt" timestamptz NOT NULL DEFAULT now())`,
  );
  await source.query(
    `INSERT INTO "Commission" (id,"ownerKey",payload) VALUES ('legacy','user:c','{"stage":"approval_deposit","payments":[{"status":"paid","simulated":true}],"messages":[{"id":"m1"}]}')`,
  );
});

after(async () => {
  await source?.destroy();
  await pg?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("financial ledger migration is retry-safe, additive, and refuses destructive rollback after records exist", async () => {
  const migration = new AddCommissionFinancialLedger1794900000000();
  const runner = source.createQueryRunner();
  await runner.connect();
  try {
    await migration.up(runner);
    await migration.up(runner);
    const legacy = await runner.query(
      `SELECT payload FROM "Commission" WHERE id='legacy'`,
    );
    assert.deepEqual(legacy[0].payload, {
      stage: "approval_deposit",
      payments: [{ status: "paid", simulated: true }],
      messages: [{ id: "m1" }],
    });
    assert.equal(
      (
        await runner.query(
          `SELECT count(*)::int count FROM "CommissionFinancialEvent"`,
        )
      )[0].count,
      0,
    );
    await migration.down(runner);
    assert.equal(
      (
        await runner.query(
          `SELECT to_regclass('"CommissionFinancialEvent"') table_name`,
        )
      )[0].table_name,
      null,
    );

    await migration.up(runner);
    const [attempt] = await runner.query(
      `INSERT INTO "CommissionPaymentAttempt" ("commissionId","customerKey","operationId","requestHash",kind,method,"amountToman","quoteRevision",status) VALUES ('legacy','user:c',gen_random_uuid(),'x','deposit','zarinpal',1000,1,'verified') RETURNING id`,
    );
    await assert.rejects(
      () => migration.down(runner),
      /Refusing to remove commission payment or refund history/,
    );
    assert.equal(
      (
        await runner.query(
          `SELECT count(*)::int count FROM "CommissionPaymentAttempt" WHERE id=$1`,
          [attempt.id],
        )
      )[0].count,
      1,
    );
  } finally {
    await runner.release();
  }
});
