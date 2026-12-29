import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Logger } from "@nestjs/common";
import { after, before, test } from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import type { DataSource } from "typeorm";
import { createAppDataSource } from "./data-source";
import { ensureCommissionRegistrationTables } from "./commission-registration-bootstrap";

let pg: EmbeddedPostgres;
let databaseDir: string;
let dataSource: DataSource;

before(async () => {
  databaseDir = mkdtempSync(path.join(tmpdir(), "rad-commission-bootstrap-"));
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
    onLog: () => {},
    onError: () => {},
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("rad_test");
  dataSource = createAppDataSource({
    url: `postgresql://rad:rad@127.0.0.1:${port}/rad_test`,
    synchronize: false,
  } as never);
  await dataSource.initialize();
  await dataSource.query(
    `CREATE TABLE "User" (id text PRIMARY KEY, name text NOT NULL, role text NOT NULL, status text NOT NULL DEFAULT 'active')`,
  );
  await dataSource.query(
    `CREATE TABLE "Commission" (id text PRIMARY KEY, "ownerKey" text NOT NULL, payload jsonb NOT NULL, lifecycle jsonb, "categoryId" text, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now())`,
  );
});

after(async () => {
  await dataSource?.destroy();
  await pg?.stop();
  rmSync(databaseDir, { recursive: true, force: true });
});

test("ensureCommissionRegistrationTables creates registration receipt storage", async () => {
  await ensureCommissionRegistrationTables(dataSource, new Logger("test"));
  const [{ t }] = await dataSource.query(
    `SELECT to_regclass('"CommissionRegistrationReceipt"') AS t`,
  );
  assert.ok(String(t).includes("CommissionRegistrationReceipt"));
});
