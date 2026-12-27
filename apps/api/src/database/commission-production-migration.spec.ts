import "reflect-metadata";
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
import { AddCommissionProduction1795000000000 } from "./migrations/1795000000000-AddCommissionProduction";

let pg: EmbeddedPostgres;
let dir: string;
let source: DataSource;

before(async () => {
  dir = mkdtempSync(
    path.join(tmpdir(), "rad-commission-production-migration-"),
  );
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
    throw new Error("Refusing non-local production migration target.");
  source = createAppDataSource({ url, synchronize: false } as never);
  await source.initialize();
  await source.query(
    `CREATE TABLE "Commission" (id text PRIMARY KEY, "ownerKey" text NOT NULL, payload jsonb NOT NULL, lifecycle jsonb, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now())`,
  );
  await source.query(
    `INSERT INTO "Commission" (id,"ownerKey",payload,lifecycle) VALUES ('legacy','user:c','{"stage":"complete","payments":[{"status":"paid","simulated":true}]}','{"phase":"fulfillment","shipmentStatus":"not_ready","blocked":true,"revision":0}')`,
  );
});

after(async () => {
  await source?.destroy();
  await pg?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("production migration is additive, retry-safe, and refuses rollback after history exists", async () => {
  const migration = new AddCommissionProduction1795000000000();
  const runner = source.createQueryRunner();
  await runner.connect();
  try {
    await migration.up(runner);
    await migration.up(runner);
    const legacy = await runner.query(
      `SELECT payload, lifecycle FROM "Commission" WHERE id = 'legacy'`,
    );
    assert.equal(legacy[0].payload.stage, "complete");
    assert.equal(legacy[0].payload.payments[0].simulated, true);
    assert.equal(legacy[0].lifecycle.phase, "fulfillment");
    assert.equal(legacy[0].lifecycle.shipmentStatus, "not_ready");
    assert.equal(
      (
        await runner.query(
          `SELECT count(*)::int AS count FROM "CommissionProductionState"`,
        )
      )[0].count,
      0,
    );
    await migration.down(runner);
    assert.equal(
      (
        await runner.query(
          `SELECT to_regclass('"CommissionProductionState"') AS name`,
        )
      )[0].name,
      null,
    );
    await migration.up(runner);
    await runner.query(
      `INSERT INTO "CommissionProductionState" ("commissionId","templateKey","stages","status","stageIndex","startedAt","startedBy","artistId","acceptedQuoteRevision") VALUES ('legacy','default','[]','in_progress',0,now(),'user:a','artist',1)`,
    );
    await assert.rejects(
      () => migration.down(runner),
      /Refusing to remove commission production history/,
    );
    assert.equal(
      (
        await runner.query(
          `SELECT count(*)::int AS count FROM "CommissionProductionState"`,
        )
      )[0].count,
      1,
    );
  } finally {
    await runner.release();
  }
});
