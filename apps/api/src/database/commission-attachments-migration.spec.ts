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
import { AddCommissionAttachments1794800000000 } from "./migrations/1794800000000-AddCommissionAttachments";

let pg: EmbeddedPostgres;
let dir: string;
let source: DataSource;

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "rad-commission-media-migration-"));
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
    throw new Error("Refusing non-local attachment migration test target.");
  source = createAppDataSource({ url, synchronize: false } as never);
  await source.initialize();
  await source.query(
    `CREATE TABLE "Commission" (id text PRIMARY KEY, "ownerKey" text NOT NULL, payload jsonb NOT NULL, lifecycle jsonb, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now())`,
  );
  await source.query(
    `INSERT INTO "Commission" (id,"ownerKey",payload) VALUES ('old','user:customer','{"messages":[{"id":"m-old"}],"payments":[{"status":"simulated"}]}')`,
  );
});

after(async () => {
  await source?.destroy();
  await pg?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("private attachment migration preserves existing commission JSON and retains records on rollback", async () => {
  const migration = new AddCommissionAttachments1794800000000();
  const runner = source.createQueryRunner();
  await runner.connect();
  try {
    await migration.up(runner);
    const legacy = await runner.query(
      `SELECT payload FROM "Commission" WHERE id='old'`,
    );
    assert.deepEqual(legacy[0].payload, {
      messages: [{ id: "m-old" }],
      payments: [{ status: "simulated" }],
    });
    const [row] = await runner.query(
      `INSERT INTO "CommissionAttachment" ("commissionId","ownerKey","objectKey","fileName","mimeType","sizeBytes","mediaKind","status","expiresAt") VALUES ('old','user:customer','commission-private/opaque','voice.webm','audio/webm',4,'audio','linked',now() + interval '1 day') RETURNING id`,
    );
    const linked = await runner.query(
      `UPDATE "CommissionAttachment" SET "messageId"=$2,"messageSnapshot"=$3::jsonb WHERE "id"=ANY($1::uuid[]) RETURNING "id","messageSnapshot"`,
      [[row.id], "m-old", JSON.stringify({ id: "m-old", body: "persisted" })],
    );
    assert.equal(linked[1], 1);
    assert.equal(linked[0].length, 1);
    assert.deepEqual(linked[0][0].messageSnapshot, {
      id: "m-old",
      body: "persisted",
    });
    await migration.down(runner);
    assert.equal(
      (
        await runner.query(
          `SELECT count(*)::int AS count FROM "CommissionAttachment"`,
        )
      )[0].count,
      1,
    );
    await runner.query(`DELETE FROM "CommissionAttachment" WHERE id=$1`, [
      row.id,
    ]);
    await migration.down(runner);
    assert.equal(
      (
        await runner.query(
          `SELECT to_regclass('"CommissionAttachment"') AS table_name`,
        )
      )[0].table_name,
      null,
    );
    assert.deepEqual(
      (await runner.query(`SELECT payload FROM "Commission" WHERE id='old'`))[0]
        .payload,
      legacy[0].payload,
    );
  } finally {
    await runner.release();
  }
});
