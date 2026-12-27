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
import { AddArtistAssignment1794700000000 } from "./migrations/1794700000000-AddArtistAssignment";

let pg: EmbeddedPostgres;
let databaseDir: string;
let dataSource: DataSource;

before(async () => {
  databaseDir = mkdtempSync(path.join(tmpdir(), "rad-artist-migration-"));
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const value = typeof addr === "object" && addr ? addr.port : 0;
      server.close((error) => (error ? reject(error) : resolve(value)));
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
    throw new Error("Refusing non-local PostgreSQL migration target.");
  dataSource = createAppDataSource({ url, synchronize: false } as never);
  await dataSource.initialize();
  await dataSource.query(
    `CREATE TABLE "User" (id text PRIMARY KEY, name text NOT NULL, role text NOT NULL, status text NOT NULL DEFAULT 'active')`,
  );
  await dataSource.query(
    `CREATE TABLE "Category" (id text PRIMARY KEY, slug text NOT NULL UNIQUE, "parentId" text, name jsonb NOT NULL)`,
  );
  await dataSource.query(
    `CREATE TABLE "Commission" (id text PRIMARY KEY, "ownerKey" text NOT NULL, payload jsonb NOT NULL, lifecycle jsonb, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now())`,
  );
  await dataSource.query(
    `INSERT INTO "User" (id,name,role) VALUES ('old-artist','Old artist','artist'),('customer','Customer','customer')`,
  );
  await dataSource.query(
    `INSERT INTO "Category" (id,slug,name) VALUES ('cat','ceramics','{"fa":"سفال","en":"Ceramics"}')`,
  );
  await dataSource.query(
    `INSERT INTO "Commission" (id,"ownerKey",payload,lifecycle) VALUES ('old-order','user:customer','{"payments":[{"status":"paid"}],"messages":[{"id":"m1"}]}','{"version":1,"phase":"making","assignedArtistId":null,"blocked":true,"reconciliation":["assignment_unverified","legacy_payments_require_reconciliation"]}')`,
  );
});

after(async () => {
  await dataSource?.destroy();
  await pg?.stop();
  if (databaseDir) rmSync(databaseDir, { recursive: true, force: true });
});

test("artist migration is additive, provisions safe defaults, and refuses destructive rollback after assignment data exists", async () => {
  const migration = new AddArtistAssignment1794700000000();
  const runner = dataSource.createQueryRunner();
  await runner.connect();
  try {
    await migration.up(runner);
    await runner.query(
      `SELECT set_config('rad.commission_lifecycle_writer','v1',false)`,
    );
    await assert.rejects(
      () =>
        runner.query(
          `INSERT INTO "Commission" (id,"ownerKey",payload,lifecycle) VALUES ('old-api-write','user:customer','{}','{}')`,
        ),
      /Phase 1 commission writes are quiesced/,
    );
    await assert.rejects(
      () =>
        runner.query(
          `UPDATE "Commission" SET payload=payload || '{"legacyWrite":true}'::jsonb WHERE id='old-order'`,
        ),
      /Phase 1 commission writes are quiesced/,
    );
    await runner.query(
      `SELECT set_config('rad.commission_lifecycle_writer','v2',false)`,
    );
    await runner.query(
      `INSERT INTO "Commission" (id,"ownerKey",payload,lifecycle) VALUES ('new-api-write','user:customer','{}','{}')`,
    );
    await runner.query(`DELETE FROM "Commission" WHERE id='new-api-write'`);
    const [profile] = await dataSource.query(
      `SELECT available,capacity,"autoAssignEnabled" FROM "ArtistProfile" WHERE "artistId"='old-artist'`,
    );
    assert.deepEqual(profile, {
      available: true,
      capacity: 3,
      autoAssignEnabled: true,
    });
    const [specialties] = await dataSource.query(
      `SELECT count(*)::int AS count FROM "ArtistSpecialty" WHERE "artistId"='old-artist'`,
    );
    assert.equal(specialties.count, 0);
    await dataSource.query(
      `INSERT INTO "User" (id,name,role) VALUES ('new-artist','New artist','artist')`,
    );
    const [newProfile] = await dataSource.query(
      `SELECT count(*)::int AS count FROM "ArtistProfile" WHERE "artistId"='new-artist'`,
    );
    assert.equal(newProfile.count, 1);
    await dataSource.query(
      `INSERT INTO "ArtistSpecialty" ("artistId","categoryId") VALUES ('old-artist','cat')`,
    );
    await assert.rejects(() => migration.down(runner), /restore from backup/);
    const [unchanged] = await dataSource.query(
      `SELECT payload,lifecycle FROM "Commission" WHERE id='old-order'`,
    );
    assert.deepEqual(unchanged.payload, {
      payments: [{ status: "paid" }],
      messages: [{ id: "m1" }],
    });
    assert.deepEqual(unchanged.lifecycle.reconciliation, [
      "assignment_unverified",
      "legacy_payments_require_reconciliation",
    ]);
    await dataSource.query(
      `DELETE FROM "ArtistSpecialty" WHERE "artistId"='old-artist'`,
    );
    await dataSource.query(
      `DELETE FROM "ArtistProfile" WHERE "artistId"='new-artist'`,
    );
    await dataSource.query(
      `UPDATE "User" SET role='customer' WHERE id='new-artist'`,
    );
    await migration.down(runner);
    const [tables] = await dataSource.query(
      `SELECT to_regclass('"ArtistProfile"') AS profile, to_regclass('"CommissionAssignment"') AS history`,
    );
    assert.deepEqual(tables, { profile: null, history: null });
    const [preserved] = await dataSource.query(
      `SELECT payload FROM "Commission" WHERE id='old-order'`,
    );
    assert.deepEqual(preserved.payload, {
      payments: [{ status: "paid" }],
      messages: [{ id: "m1" }],
    });
  } finally {
    await runner.release();
  }
});
