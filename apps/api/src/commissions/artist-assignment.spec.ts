import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import type { DataSource } from "typeorm";
import { createAppDataSource } from "../database/data-source";
import { isLocalDatabaseUrl } from "../database/safe-target";
import { Commission, User } from "../database/entities";
import { AddArtistAssignment1794700000000 } from "../database/migrations/1794700000000-AddArtistAssignment";
import { CommissionsService } from "./commissions.service";
import type { IdentityService } from "../common/identity.service";
import type { NoticesService } from "../notices/notices.service";
import type { Actor } from "../common/identity";
import { CURRENT_POLICY_VERSIONS } from "../policies/const";

let dataSource: DataSource;
let pg: EmbeddedPostgres;
let databaseDir: string;
let noticeRecipients: string[];
const customer: Actor = {
  user: {
    id: "customer-1",
    role: "customer",
    adminRole: null,
    name: "Customer",
    email: "customer@example.test",
    phone: null,
  },
  guestId: "guest-customer",
} as Actor;
const manager: Actor = {
  user: {
    id: "manager-1",
    role: "admin",
    adminRole: "manager",
    name: "Manager",
    email: "manager@example.test",
    phone: null,
  },
  guestId: "guest-manager",
} as Actor;
const editor: Actor = {
  user: {
    id: "editor-1",
    role: "admin",
    adminRole: "editor",
    name: "Editor",
    email: "editor@example.test",
    phone: null,
  },
  guestId: "guest-editor",
} as Actor;
let service: CommissionsService;

before(async () => {
  databaseDir = mkdtempSync(path.join(tmpdir(), "rad-artist-assignment-"));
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
    throw new Error("Refusing non-local PostgreSQL test target.");
  dataSource = createAppDataSource({ url, synchronize: true } as never);
  await dataSource.initialize();
  const runner = dataSource.createQueryRunner();
  await runner.connect();
  await new AddArtistAssignment1794700000000().up(runner);
  await runner.release();
  await dataSource.query(
    `INSERT INTO "Category" (id,slug,"parentId",name) VALUES ('ceramics','ceramics',NULL,'{"fa":"سفال و سرامیک","en":"Ceramics"}'),('mugs','mugs','ceramics','{"fa":"ماگ","en":"Mugs"}')`,
  );
  noticeRecipients = [];
  const identity = {
    key: (actor: Actor) =>
      actor.user ? `user:${actor.user.id}` : `guest:${actor.guestId}`,
  } as IdentityService;
  const notices = {
    createForOwner: async (owner: string) => {
      noticeRecipients.push(owner);
    },
  } as unknown as NoticesService;
  service = new CommissionsService(
    dataSource.getRepository(Commission),
    identity,
    notices,
  );
});

after(async () => {
  await dataSource?.destroy();
  await pg?.stop();
  if (databaseDir) rmSync(databaseDir, { recursive: true, force: true });
});

async function addArtist(id: string, capacity = 3, enabled = true) {
  await dataSource.getRepository(User).save({
    id,
    name: id,
    email: `${id}@example.test`,
    role: "artist",
    status: "active",
  });
  await dataSource.query(
    `UPDATE "ArtistProfile" SET capacity=$2, "autoAssignEnabled"=$3 WHERE "artistId"=$1`,
    [id, capacity, enabled],
  );
  await dataSource.query(
    `INSERT INTO "ArtistSpecialty" ("artistId","categoryId") VALUES ($1,'ceramics')`,
    [id],
  );
}

function input(category = "ceramics") {
  return {
    customerName: "Customer",
    title: { fa: "سفارش", en: "Order" },
    brief: {
      concept: "cup",
      dimensions: "10cm",
      material: "clay",
      intendedUse: "tea",
      budget: "500000",
      permission: "artist may adjust",
      category,
    },
    acceptedPolicies: {
      custom: CURRENT_POLICY_VERSIONS.custom,
      terms: CURRENT_POLICY_VERSIONS.terms,
      privacy: CURRENT_POLICY_VERSIONS.privacy,
    },
  };
}

test("category round robin alternates eligible artists and notifies each assignment", async () => {
  await addArtist("artist-a");
  await addArtist("artist-b");
  const one = await service.create(customer, input());
  const two = await service.create(customer, input());
  const three = await service.create(customer, input());
  assert.deepEqual(
    [
      one.lifecycle.assignedArtistId,
      two.lifecycle.assignedArtistId,
      three.lifecycle.assignedArtistId,
    ],
    ["artist-a", "artist-b", "artist-a"],
  );
  assert.deepEqual(noticeRecipients.slice(-3), [
    "user:artist-a",
    "user:artist-b",
    "user:artist-a",
  ]);
});

test("registration retries return the same persisted commission and reject changed reuse", async () => {
  const operationId = "1cb503a0-28ae-46c2-9fb8-01418c535ad9";
  const first = await service.create(customer, {
    ...input("unknown"),
    operationId,
  });
  const retry = await service.create(customer, {
    ...input("unknown"),
    operationId,
  });
  assert.equal(retry.id, first.id);
  await assert.rejects(
    () => service.create(customer, { ...input("ceramics"), operationId }),
    /شناسه ثبت سفارش/,
  );
});

test("inactive specialties do not match and no-artist orders persist explicitly unassigned", async () => {
  await dataSource.query(
    `UPDATE "ArtistProfile" SET available=false WHERE "artistId" IN ('artist-a','artist-b')`,
  );
  const result = await service.create(customer, input());
  assert.equal(result.lifecycle.assignedArtistId, null);
  assert.equal(result.lifecycle.blocked, true);
  const row = await dataSource
    .getRepository(Commission)
    .findOneByOrFail({ id: result.id });
  assert.equal(row.categoryId, "ceramics");
  const history = await dataSource.query(
    `SELECT source,reason FROM "CommissionAssignment" WHERE "commissionId"=$1`,
    [result.id],
  );
  assert.deepEqual(history, [
    { source: "unassigned", reason: "no_eligible_artist" },
  ]);
});

test("concurrent registrations cannot oversubscribe capacity", async () => {
  await addArtist("artist-capacity", 1);
  const [left, right] = await Promise.all([
    service.create(customer, input()),
    service.create(customer, input()),
  ]);
  const assigned = [left, right].filter(
    (commission) => commission.lifecycle.assignedArtistId === "artist-capacity",
  );
  const fallback = [left, right].filter(
    (commission) => commission.lifecycle.assignedArtistId === null,
  );
  assert.equal(assigned.length, 1);
  assert.equal(fallback.length, 1);
  const [count] = await dataSource.query(
    `SELECT count(*)::int AS count FROM "Commission" WHERE lifecycle->>'assignedArtistId'='artist-capacity' AND lifecycle->>'phase' NOT IN ('delivered','declined','cancelled')`,
  );
  assert.equal(Number(count.count), 1);
});

test("different category cursors serialize a shared artist capacity reservation", async () => {
  await addArtist("artist-shared-capacity", 1);
  await dataSource.query(
    `UPDATE "ArtistProfile" SET available=false,"autoAssignEnabled"=false WHERE "artistId" <> 'artist-shared-capacity'`,
  );
  const [parentCategoryOrder, childCategoryOrder] = await Promise.all([
    service.create(customer, input("ceramics")),
    service.create(customer, input("mugs")),
  ]);
  const assignments = [parentCategoryOrder, childCategoryOrder].map(
    (commission) => commission.lifecycle.assignedArtistId,
  );
  assert.equal(
    assignments.filter((artistId) => artistId === "artist-shared-capacity")
      .length,
    1,
  );
  assert.equal(assignments.filter((artistId) => artistId === null).length, 1);
});

test("category child specialties support their parent category", async () => {
  await dataSource.getRepository(User).save({
    id: "artist-child",
    name: "Child specialist",
    email: "child@example.test",
    role: "artist",
    status: "active",
  });
  await dataSource.query(
    `INSERT INTO "ArtistSpecialty" ("artistId","categoryId") VALUES ('artist-child','mugs')`,
  );
  const result = await service.create(customer, input("ceramics"));
  assert.ok(result.lifecycle.assignedArtistId);
});

test("artist management has an independent manager permission and rejects unauthorized actors", async () => {
  const rows = await service.listArtistManagement(manager);
  assert.ok(rows.some((artist: { id: string }) => artist.id === "artist-a"));
  await assert.rejects(
    () => service.listArtistManagement(editor),
    /دسترسی لازم/,
  );
  await assert.rejects(
    () =>
      service.updateArtistManagement(editor, "artist-a", {
        categoryIds: ["ceramics"],
        available: true,
        unavailableUntil: null,
        capacity: 4,
        autoAssignEnabled: true,
      }),
    /دسترسی لازم/,
  );
  const updated = await service.updateArtistManagement(manager, "artist-a", {
    categoryIds: ["mugs"],
    available: false,
    unavailableUntil: null,
    capacity: 5,
    autoAssignEnabled: false,
  });
  const artist = updated.find((item: { id: string }) => item.id === "artist-a");
  assert.equal(artist.available, false);
  assert.equal(Number(artist.capacity), 5);
  assert.equal(artist.autoAssignEnabled, false);
  assert.deepEqual(
    artist.specialties.map((row: { id: string }) => row.id),
    ["mugs"],
  );
});

test("manual assignment and reassignment preserve reconciliation holds and audit each change", async () => {
  await dataSource.query(
    `UPDATE "ArtistProfile" SET available=true, "autoAssignEnabled"=true, capacity=10 WHERE "artistId" IN ('artist-a','artist-b')`,
  );
  const created = await service.create(customer, input("unmapped"));
  const row = await dataSource
    .getRepository(Commission)
    .findOneByOrFail({ id: created.id });
  row.lifecycle = {
    ...row.lifecycle!,
    reconciliation: [
      "assignment_unverified",
      "legacy_payments_require_reconciliation",
    ],
    blocked: true,
  };
  await dataSource.getRepository(Commission).save(row);
  const firstOp = "a9c1c177-2cd0-46b0-b43b-7ca1c6b7b263";
  const request = {
    operationId: firstOp,
    expectedRevision: 0,
    command: {
      type: "assign" as const,
      artistId: "artist-a",
      reason: { fa: "تخصص مرتبط", en: "Specialty match" },
    },
  };
  const first = await service.executeCommand(manager, created.id, request);
  assert.equal(first.lifecycle.assignedArtistId, "artist-a");
  assert.deepEqual(first.lifecycle.reconciliation, [
    "legacy_payments_require_reconciliation",
  ]);
  assert.equal(first.lifecycle.blocked, true);
  const retry = await service.executeCommand(manager, created.id, request);
  assert.deepEqual(retry, first);
  const second = await service.executeCommand(manager, created.id, {
    operationId: "da11d818-4aeb-4cbc-aeef-e793434825c2",
    expectedRevision: 1,
    command: {
      type: "assign",
      artistId: "artist-b",
      reason: { fa: "توزیع ظرفیت", en: "Capacity balance" },
    },
  });
  assert.equal(second.lifecycle.assignedArtistId, "artist-b");
  const history = await dataSource.query(
    `SELECT "previousArtistId","artistId","source","reason" FROM "CommissionAssignment" WHERE "commissionId"=$1 AND source='manual' ORDER BY "createdAt"`,
    [created.id],
  );
  assert.equal(history.length, 2);
  assert.equal(history[1].previousArtistId, "artist-a");
  assert.equal(history[1].artistId, "artist-b");
  assert.equal(history[1].reason, "توزیع ظرفیت");
});

test("manual assignment checks authorization and cannot exceed capacity", async () => {
  await dataSource.query(
    `UPDATE "ArtistProfile" SET available=true WHERE "artistId"='artist-capacity'`,
  );
  const created = await service.create(customer, input("unmapped"));
  await assert.rejects(
    () =>
      service.executeCommand(customer, created.id, {
        operationId: "921ff0a5-390e-419d-b7aa-5a6c45f0141f",
        expectedRevision: 0,
        command: {
          type: "assign",
          artistId: "artist-capacity",
          reason: { fa: "دلیل", en: "Reason" },
        },
      }),
    /دسترسی لازم/,
  );
  await assert.rejects(
    () =>
      service.executeCommand(manager, created.id, {
        operationId: "921ff0a5-390e-419d-b7aa-5a6c45f01420",
        expectedRevision: 0,
        command: {
          type: "assign",
          artistId: "artist-capacity",
          reason: { fa: "دلیل", en: "Reason" },
        },
      }),
    /ظرفیت هم‌زمان/,
  );
});

test("inactive accounts, temporary leave, and auto-assignment suspension are excluded", async () => {
  await addArtist("artist-timeoff");
  await dataSource.query(
    `UPDATE "ArtistProfile" SET available=false,"autoAssignEnabled"=false WHERE "artistId"<>'artist-timeoff'`,
  );
  const setTimeoff = async (until: string | null) =>
    dataSource.query(
      `UPDATE "ArtistProfile" SET available=true,"autoAssignEnabled"=true,"unavailableUntil"=$2 WHERE "artistId"=$1`,
      ["artist-timeoff", until],
    );
  await setTimeoff(new Date(Date.now() + 60_000).toISOString());
  assert.equal(
    (await service.create(customer, input())).lifecycle.assignedArtistId,
    null,
  );
  await setTimeoff(null);
  await dataSource
    .getRepository(User)
    .update({ id: "artist-timeoff" }, { status: "inactive" });
  assert.equal(
    (await service.create(customer, input())).lifecycle.assignedArtistId,
    null,
  );
  await dataSource
    .getRepository(User)
    .update({ id: "artist-timeoff" }, { status: "active" });
  await dataSource.query(
    `UPDATE "ArtistProfile" SET "autoAssignEnabled"=false WHERE "artistId"='artist-timeoff'`,
  );
  assert.equal(
    (await service.create(customer, input())).lifecycle.assignedArtistId,
    null,
  );
});

test("terminal commission phases release workload capacity", async () => {
  await dataSource.query(
    `UPDATE "ArtistProfile" SET available=false,"autoAssignEnabled"=false WHERE "artistId"<>'artist-capacity'`,
  );
  await dataSource.query(
    `UPDATE "ArtistProfile" SET available=true,"autoAssignEnabled"=true,capacity=1 WHERE "artistId"='artist-capacity'`,
  );
  await dataSource.query(
    `UPDATE "Commission" SET lifecycle=jsonb_set(lifecycle,'{phase}','"delivered"') WHERE lifecycle->>'assignedArtistId'='artist-capacity'`,
  );
  const next = await service.create(customer, input());
  assert.equal(next.lifecycle.assignedArtistId, "artist-capacity");
});

test("workshop capacity is scoped to the current artist and excludes terminal orders", async () => {
  const artist = {
    ...customer,
    user: { ...customer.user!, id: "artist-capacity", role: "artist" },
  } as Actor;
  const capacity = await service.ownWorkshopCapacity(artist);
  assert.ok(capacity);
  assert.equal(capacity.capacity, 1);
  assert.equal(capacity.workload, 1);
  assert.equal(capacity.remainingCapacity, 0);
  await assert.rejects(
    () => service.ownWorkshopCapacity(customer),
    /دسترسی لازم/,
  );
  await assert.rejects(
    () => service.ownWorkshopCapacity(manager),
    /دسترسی لازم/,
  );
  const missing = {
    ...artist,
    user: { ...artist.user!, id: "missing-artist" },
  } as Actor;
  assert.equal(await service.ownWorkshopCapacity(missing), null);
});
