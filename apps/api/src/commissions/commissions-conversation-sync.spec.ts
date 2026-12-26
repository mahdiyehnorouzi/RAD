import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import EmbeddedPostgres from "embedded-postgres";
import { PNG } from "pngjs";
import type { DataSource } from "typeorm";
import { createAppDataSource } from "../database/data-source";
import { isLocalDatabaseUrl } from "../database/safe-target";
import {
  Commission,
  CommissionCommandReceipt,
  CommissionPaymentEvidence,
  User,
} from "../database/entities";
import { CommissionsService } from "./commissions.service";
import type { IdentityService } from "../common/identity.service";
import type { NoticesService } from "../notices/notices.service";
import type { Actor } from "../common/identity";
import type { MakingCommission } from "./commission.types";
import type { CommissionLifecycle, CommissionCommandRequest } from "@rad/types";
import { CURRENT_POLICY_VERSIONS } from "../policies/const";
import { AddArtistAssignment1794700000000 } from "../database/migrations/1794700000000-AddArtistAssignment";

/**
 * BUG-17 (RAD OBJECT Phase 01): the storefront's customer and workshop UIs
 * send commission messages through the generic whole-payload save path
 * (`saveCommission`/`saveWorkshopCommission` -> `saveMine`/`saveWorkshop`),
 * not the dedicated, lock-protected `addMineMessage`/`addArtistMessage`
 * append path the admin dashboard uses. This file characterizes that gap
 * and the fix: a new, equally lock-protected `addWorkshopMessage` entry
 * point for the storefront's maker/artist UI, plus hardening `saveAdmin`
 * so an unrelated whole-payload save can never discard messages or
 * internal notes that were appended through the message endpoints after
 * the client's local snapshot was taken.
 */

let dataSource: DataSource;
let pg: EmbeddedPostgres;
let databaseDir: string;
let commissions: CommissionsService;
let identityStub: IdentityService;
let receiptSequence = 0;

function receiptPng() {
  const image = new PNG({ width: 1, height: 1 });
  image.data = Buffer.from([receiptSequence++ % 255, 255, 255, 255]);
  return `data:image/png;base64,${PNG.sync.write(image).toString("base64")}`;
}

function actorFor(userId: string, extra: Partial<Actor["user"]> = {}): Actor {
  return {
    user: {
      id: userId,
      name: "Test",
      email: `${userId}@example.com`,
      phone: null,
      role: "customer",
      adminRole: null,
      ...extra,
    },
    guestId: `guest-${userId}`,
  } as Actor;
}

const managerActor = actorFor("manager-1", {
  role: "admin",
  adminRole: "manager",
});

before(async () => {
  databaseDir = mkdtempSync(path.join(tmpdir(), "rad-commissions-sync-"));
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const resolvedPort =
        typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(resolvedPort));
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

  const testDatabaseUrl = `postgresql://rad:rad@127.0.0.1:${port}/rad_test`;
  if (!isLocalDatabaseUrl(testDatabaseUrl)) {
    throw new Error(
      "Refusing to run DB-backed tests against a non-local database.",
    );
  }
  dataSource = createAppDataSource({
    url: testDatabaseUrl,
    synchronize: true,
  } as never);
  await dataSource.initialize();
  const migrationRunner = dataSource.createQueryRunner();
  await migrationRunner.connect();
  await new AddArtistAssignment1794700000000().up(migrationRunner);
  await migrationRunner.release();

  const notices = {
    createForOwner: async () => {},
  } as unknown as NoticesService;
  identityStub = {
    key: (actor: Actor) =>
      actor.user ? `user:${actor.user.id}` : `guest:${actor.guestId}`,
    fromRequest: async () => {
      throw new Error("not used in this spec");
    },
  } as unknown as IdentityService;
  commissions = new CommissionsService(
    dataSource.getRepository(Commission),
    identityStub,
    notices,
  );
});

after(async () => {
  await dataSource?.destroy();
  await pg?.stop();
  if (databaseDir) rmSync(databaseDir, { recursive: true, force: true });
});

function seedCommission(id: string): MakingCommission {
  const now = Date.now();
  return {
    id,
    title: { fa: "سفارش آزمایشی", en: "Test commission" },
    customerName: "مشتری آزمایشی",
    artistName: "هنرمند آزمایشی",
    brief: {
      concept: "",
      dimensions: "",
      material: "",
      intendedUse: "",
      budget: "",
      permission: "",
      category: "ceramics",
    },
    stage: "making",
    nextActor: "artist",
    estimatedCompletion: now + 1_000_000,
    createdAt: now,
    updatedAt: now,
    kilnLocked: false,
    messages: [],
    changeRequests: [],
    updates: [],
    payments: [],
    audit: [],
    internalNotes: [],
  };
}

function submittedLifecycle(
  assignedArtistId: string | null = null,
): CommissionLifecycle {
  return {
    version: 1,
    phase: "submitted",
    assignedArtistId,
    specificationRevision: 0,
    acceptedSpecificationRevision: null,
    quoteRevision: 0,
    acceptedQuoteRevision: null,
    depositStatus: "pending",
    balanceStatus: "pending",
    shipmentStatus: "not_ready",
    blocked: assignedArtistId === null,
    reconciliation: assignedArtistId === null ? ["assignment_unverified"] : [],
    revision: 0,
  };
}

async function readRow(id: string) {
  const row = await dataSource
    .getRepository(Commission)
    .findOneOrFail({ where: { id } });
  return row.payload as MakingCommission;
}

test("saveMine never persists a client-sent message (existing, intended behavior)", async () => {
  const id = `sync-savemine-${Date.now()}`;
  const ownerUserId = "customer-1";
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: `user:${ownerUserId}`,
    payload: seedCommission(id),
  });

  const current = await readRow(id);
  const withClientMessage: MakingCommission = {
    ...current,
    messages: [
      ...current.messages,
      {
        id: "client-added",
        stageId: current.stage,
        author: "customer",
        body: { fa: "پیام از کلاینت", en: "Message from client" },
        createdAt: Date.now(),
      },
    ],
  };

  await commissions.saveMine(actorFor(ownerUserId), id, withClientMessage);

  const after1 = await readRow(id);
  assert.equal(
    after1.messages.length,
    0,
    "saveMine must not let a client write to messages at all - this is intended, not a bug",
  );
});

/**
 * P0 follow-up (PR #208 review): pre-fix `saveMine` read the row through
 * `requireOwned` (unlocked), computed `next` from that one snapshot, then
 * `update()`d outside any transaction/lock - the same lost-update shape
 * `mutateCommission`'s own docstring describes, just for the one write
 * path that wasn't routed through it. Racing two real, independent async
 * calls (as commissions-concurrency.spec.ts does for the already-locked
 * paths) does not reliably land a writer inside that specific unlocked
 * read-then-write gap - the window is a few hundred microseconds on local
 * Postgres, so `Promise.all` mostly just resolves the two calls back to
 * back, no interleaving. The pre-fix bug has one deterministic trigger
 * instead: a message committed strictly BETWEEN the unlocked read and the
 * unlocked write, which this test constructs directly. The first case
 * below reproduces the pre-fix `saveMine` shape inline (not through the
 * service, which no longer has this shape at all) to prove the mechanism
 * is real and the loss is not probabilistic. The second case calls the
 * actual, fixed `saveMine` and proves it cannot reproduce that loss
 * however long a caller's payload has been stale, because it no longer
 * performs a read in application code before its lock-protected write.
 */
test("the pre-fix read-then-write shape loses a message committed in the gap; the real saveMine cannot", async () => {
  const legacyId = `sync-savemine-legacy-shape-${Date.now()}`;
  const ownerUserId = "customer-6";
  await dataSource.getRepository(Commission).save({
    id: legacyId,
    ownerKey: `user:${ownerUserId}`,
    payload: seedCommission(legacyId),
  });

  // Exactly pre-fix saveMine's two steps, with a real commit forced into
  // the gap between them.
  const staleRead = await dataSource
    .getRepository(Commission)
    .findOneOrFail({ where: { id: legacyId } });
  await commissions.addArtistMessage(managerActor, legacyId, {
    fa: "پیام در فاصله‌ی خواندن و نوشتن",
    en: "Message committed in the read-write gap",
  });
  const legacyNext = {
    ...(staleRead.payload as MakingCommission),
    title: { fa: "عنوان ویرایش‌شده", en: "Edited title" },
    updatedAt: Date.now(),
  };
  await dataSource
    .getRepository(Commission)
    .update({ id: legacyId }, { payload: legacyNext });

  const afterLegacyShape = await readRow(legacyId);
  assert.equal(
    afterLegacyShape.messages.length,
    0,
    "demonstrates the pre-fix mechanism: a message committed between the unlocked read and write is discarded",
  );

  // Same scenario, but through the real (fixed) saveMine.
  const fixedId = `sync-savemine-fixed-${Date.now()}`;
  await dataSource.getRepository(Commission).save({
    id: fixedId,
    ownerKey: `user:${ownerUserId}`,
    payload: seedCommission(fixedId),
  });
  const customer = actorFor(ownerUserId, { role: "customer" });
  const staleClientPayload = (
    await dataSource
      .getRepository(Commission)
      .findOneOrFail({ where: { id: fixedId } })
  ).payload as MakingCommission;
  await commissions.addArtistMessage(managerActor, fixedId, {
    fa: "پیام در فاصله‌ی خواندن و نوشتن",
    en: "Message committed in the read-write gap",
  });
  await commissions.saveMine(customer, fixedId, {
    ...staleClientPayload,
    title: { fa: "عنوان ویرایش‌شده", en: "Edited title" },
  });

  const afterFixedSaveMine = await readRow(fixedId);
  assert.equal(
    afterFixedSaveMine.messages.length,
    1,
    "the real saveMine must not lose a message committed before it runs, however stale the caller's own payload is",
  );
  assert.equal(
    afterFixedSaveMine.title.en,
    "Edited title",
    "the brief edit itself must still apply",
  );
});

test("a message added via the safe path survives an unrelated saveAdmin save built from a stale snapshot", async () => {
  const id = `sync-saveadmin-${Date.now()}`;
  const ownerUserId = "customer-2";
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: `user:${ownerUserId}`,
    payload: seedCommission(id),
  });

  // The workshop UI's local snapshot, captured before the new message exists.
  const staleSnapshot = await readRow(id);

  // Meanwhile, the admin dashboard (or the storefront workshop message box,
  // once fixed) appends a message through the safe, locked path.
  await commissions.addArtistMessage(managerActor, id, {
    fa: "پیام از دفتر کوره",
    en: "Message from the workshop",
  });
  const afterMessage = await readRow(id);
  assert.equal(afterMessage.messages.length, 1, "sanity: the message landed");

  // Now an unrelated save (e.g. updating the brief/stage) goes out, built
  // from the pre-message snapshot, via the same whole-payload save path the
  // storefront workshop UI uses for everything else.
  await assert.rejects(() =>
    commissions.saveAdmin(managerActor, id, {
      ...staleSnapshot,
      stage: "firing",
    }),
  );

  const afterUnrelatedSave = await readRow(id);
  assert.equal(
    afterUnrelatedSave.messages.length,
    1,
    "a forbidden whole-payload stage change must not discard the message",
  );
  assert.equal(
    afterUnrelatedSave.stage,
    "making",
    "the whole-payload save must not mutate workflow state",
  );
});

test("a maker (artist) can send a commission message through the new safe workshop endpoint", async () => {
  const id = `sync-workshop-message-${Date.now()}`;
  const ownerUserId = "customer-3";
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: `user:${ownerUserId}`,
    payload: seedCommission(id),
    lifecycle: submittedLifecycle("artist-1"),
  });

  const maker = actorFor("artist-1", { role: "artist" });
  await commissions.addWorkshopMessage(maker, id, {
    fa: "پیام هنرمند",
    en: "Artist message",
  });

  const after1 = await readRow(id);
  assert.equal(after1.messages.length, 1);
  assert.equal(after1.messages[0].author, "artist");
  assert.equal(after1.messages[0].body.en, "Artist message");
});

test("artist workshop reads hide staff-only notes and workshop writes reject internal-note flags", async () => {
  const id = `sync-workshop-private-${Date.now()}`;
  const payload = seedCommission(id);
  payload.internalNotes = [
    {
      id: "private-note-1",
      stageId: payload.stage,
      author: "artist",
      internal: true,
      body: { fa: "یادداشت محرمانه", en: "Private staff note" },
      createdAt: Date.now(),
    },
  ];
  payload.messages = [
    {
      id: "private-message-1",
      stageId: payload.stage,
      author: "artist",
      internal: true,
      body: { fa: "گفت‌وگوی داخلی", en: "Internal conversation" },
      createdAt: Date.now(),
    },
    {
      id: "public-message-1",
      stageId: payload.stage,
      author: "artist",
      body: { fa: "پیام عمومی", en: "Public message" },
      createdAt: Date.now(),
    },
  ];
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: "user:customer-private",
    payload,
    lifecycle: submittedLifecycle("artist-1"),
  });
  const artist = actorFor("artist-1", { role: "artist" });
  const workshop = await commissions.getWorkshopCommission(artist, id);
  assert.deepEqual(workshop.internalNotes, []);
  assert.deepEqual(
    workshop.messages.map((message) => message.id),
    ["public-message-1"],
  );
  await assert.rejects(() =>
    commissions.addWorkshopMessage(
      artist,
      id,
      { fa: "یادداشت", en: "Note" },
      true,
    ),
  );
});

/**
 * P0 follow-up (PR #208 review): `addWorkshopMessage` used to return
 * `addArtistMessage`'s result as-is, which is the Admin DTO
 * (`toAdmin`'s shape - ownerKey/concept/artistName at the top level, the
 * full commission nested under `.payload`). The storefront's commissions
 * controller and `saveWorkshopCommission`/`addCommissionMessage` client
 * both expect a plain `MakingCommission` (the same contract `saveMine`/
 * `addMineMessage`/`saveWorkshop` already return), so the storefront was
 * one `.payload` away from reading the wrong shape - this test asserts
 * the complete response shape, not just that the message is present.
 */
test("addWorkshopMessage returns a plain MakingCommission, not the Admin DTO shape", async () => {
  const id = `sync-workshop-message-shape-${Date.now()}`;
  const ownerUserId = "customer-7";
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: `user:${ownerUserId}`,
    payload: seedCommission(id),
    lifecycle: submittedLifecycle("artist-1"),
  });

  const maker = actorFor("artist-1", { role: "artist" });
  const result = await commissions.addWorkshopMessage(maker, id, {
    fa: "پیام هنرمند",
    en: "Artist message",
  });

  // MakingCommission-only fields: present and matching the stored row.
  assert.equal(result.id, id);
  assert.equal(typeof result.brief, "object");
  assert.ok(Array.isArray(result.audit));
  assert.ok(Array.isArray(result.payments));
  assert.ok(Array.isArray(result.changeRequests));
  assert.ok(Array.isArray(result.internalNotes));
  assert.equal(typeof result.stage, "string");
  assert.equal(result.messages.length, 1);
  assert.equal(result.messages[0].body.en, "Artist message");

  // Admin-DTO-only fields must NOT be present at the top level - if they
  // are, this is the Admin DTO again, not a MakingCommission.
  assert.equal(
    "ownerKey" in result,
    false,
    "must not leak the Admin DTO's ownerKey field",
  );
  assert.equal(
    "payload" in result,
    false,
    "must not be the Admin DTO with the real commission nested under .payload",
  );

  // Matches saveWorkshop's own established contract exactly.
  const fromSaveWorkshop = await commissions.saveWorkshop(maker, id, result);
  assert.deepEqual(
    Object.keys(result).sort(),
    Object.keys(fromSaveWorkshop).sort(),
  );
});

test("a non-maker cannot send a message through the workshop endpoint", async () => {
  const id = `sync-workshop-forbidden-${Date.now()}`;
  const ownerUserId = "customer-4";
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: `user:${ownerUserId}`,
    payload: seedCommission(id),
  });

  const customer = actorFor(ownerUserId, { role: "customer" });
  await assert.rejects(() =>
    commissions.addWorkshopMessage(customer, id, {
      fa: "تلاش غیرمجاز",
      en: "Unauthorized attempt",
    }),
  );

  const after1 = await readRow(id);
  assert.equal(after1.messages.length, 0);
});

test("concurrent messages from the admin/workshop side and the customer side both survive", async () => {
  const id = `sync-cross-actor-${Date.now()}`;
  const ownerUserId = "customer-5";
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: `user:${ownerUserId}`,
    payload: seedCommission(id),
  });

  const customer = actorFor(ownerUserId, { role: "customer" });

  await Promise.all([
    commissions.addArtistMessage(managerActor, id, {
      fa: "پیام هنرمند همزمان",
      en: "Concurrent artist message",
    }),
    commissions.addMineMessage(customer, id, {
      fa: "پیام مشتری همزمان",
      en: "Concurrent customer message",
    }),
  ]);

  const after1 = await readRow(id);
  assert.equal(
    after1.messages.length,
    2,
    "both the artist's and the customer's concurrent messages must survive",
  );
  const authors = after1.messages.map((message) => message.author).sort();
  assert.deepEqual(authors, ["artist", "customer"]);
});

test("a failed message send (not-found commission) leaves no partial state", async () => {
  await assert.rejects(() =>
    commissions.addArtistMessage(managerActor, "does-not-exist", {
      fa: "پیام",
      en: "Message",
    }),
  );
});

test("retrying the same operation does not append another message", async () => {
  const id = "sync-retry-operation";
  const customer = actorFor("retry-customer");
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: "user:retry-customer",
    payload: seedCommission(id),
  });
  const body = { fa: "پیام", en: "Message" };
  const operationId = "bba0cf60-dc66-4b5b-bd18-6fe064490e04";
  const initial = await readRow(id);
  await Promise.all([
    commissions.addMineMessage(customer, id, body, operationId),
    commissions.addMineMessage(customer, id, body, operationId),
  ]);
  const after = await readRow(id);
  assert.equal(after.messages.length, 1);
  assert.ok(after.updatedAt > initial.updatedAt);
  await assert.rejects(() =>
    commissions.addMineMessage(
      customer,
      id,
      { fa: "دیگر", en: "Different" },
      operationId,
    ),
  );
  await commissions.addMineMessage(
    customer,
    id,
    body,
    "2af273ee-cc25-44b1-82a4-47a448558c4d",
  );
  const final = await readRow(id);
  assert.equal(final.messages.length, 2);
  assert.ok(final.updatedAt > after.updatedAt);
});

test("commission registration persists the customer owner and server-created lifecycle", async () => {
  const customer = actorFor(`registration-${Date.now()}`);
  const created = await commissions.create(customer, {
    customerName: "Customer Registration QA",
    title: { fa: "سفارش آزمایشی", en: "Registration QA" },
    brief: {
      concept: "A small ceramic cup",
      dimensions: "10 cm",
      material: "Ceramic",
      intendedUse: "Tea",
      budget: "500000",
      permission: "Artist may adjust details",
      category: "mug",
    },
    acceptedPolicies: {
      custom: CURRENT_POLICY_VERSIONS.custom,
      terms: CURRENT_POLICY_VERSIONS.terms,
      privacy: CURRENT_POLICY_VERSIONS.privacy,
    },
  });
  const stored = await dataSource.getRepository(Commission).findOneByOrFail({
    id: created.id,
  });
  assert.equal(stored.ownerKey, `user:${customer.user!.id}`);
  assert.ok(stored.lifecycle);
  const lifecycle = stored.lifecycle;
  const payload = stored.payload as MakingCommission;
  assert.equal(lifecycle.phase, "submitted");
  assert.equal(lifecycle.revision, 0);
  assert.equal(lifecycle.blocked, true);
  assert.ok(lifecycle.reconciliation.includes("assignment_unverified"));
  assert.equal(payload.stage, "design_submitted");
  assert.deepEqual(payload.payments, []);
  assert.equal(
    (await commissions.getMine(customer, created.id)).id,
    created.id,
  );
});

test("another customer cannot use legacy or lifecycle endpoints for an owned commission", async () => {
  const id = `commission-id-or-${Date.now()}`;
  const owner = actorFor(`id-owner-${Date.now()}`);
  const attacker = actorFor(`id-attacker-${Date.now()}`);
  const originalPayload = seedCommission(id);
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: `user:${owner.user!.id}`,
    payload: originalPayload,
    lifecycle: submittedLifecycle(),
  });

  assert.deepEqual(await commissions.listMine(attacker), []);
  await assert.rejects(() => commissions.getMine(attacker, id));
  await assert.rejects(() =>
    commissions.saveMine(attacker, id, seedCommission(id)),
  );
  await assert.rejects(() =>
    commissions.addMineMessage(attacker, id, {
      fa: "دسترسی غیرمجاز",
      en: "Unauthorized",
    }),
  );
  await assert.rejects(() =>
    commissions.executeCommand(attacker, id, {
      operationId: "2a5dd4e0-f3d0-4b2c-a1e2-dcb19b057b10",
      expectedRevision: 0,
      command: { type: "cancel" },
    }),
  );
  await assert.rejects(() =>
    commissions.submitPaymentEvidence(attacker, id, {
      operationId: "6d2d83e3-71b8-4581-b939-274a220a5215",
      expectedRevision: 0,
      kind: "deposit",
      receiptImage: receiptPng(),
    }),
  );
  assert.deepEqual(await readRow(id), originalPayload);
});

test("lifecycle commands are revision-checked, idempotent, and keep assignment actor-scoped", async () => {
  const id = `lifecycle-command-${Date.now()}`;
  const payload = { ...seedCommission(id), stage: "design_submitted" as const };
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: "user:lifecycle-customer",
    payload,
    lifecycle: submittedLifecycle(),
  });
  await dataSource.getRepository(User).save({
    id: "artist-lifecycle-1",
    name: "هنرمند یک",
    email: null,
    phone: null,
    passwordHash: null,
    googleId: null,
    verifiedPhone: null,
    role: "artist",
    adminRole: null,
    status: "active",
  });

  const request: CommissionCommandRequest = {
    operationId: "e35a212d-f71e-43ea-8434-d815f9a903d2",
    expectedRevision: 0,
    command: {
      type: "assign",
      artistId: "artist-lifecycle-1",
      reason: { fa: "تخصیص آزمایشی", en: "Test assignment" },
    },
  };
  const first = await commissions.executeCommand(managerActor, id, request);
  const retry = await commissions.executeCommand(managerActor, id, request);
  assert.deepEqual(retry, first);
  assert.equal(first.lifecycle.assignedArtistId, "artist-lifecycle-1");
  assert.equal(first.revision, 1);
  assert.equal(
    await dataSource
      .getRepository(CommissionCommandReceipt)
      .countBy({ commissionId: id }),
    1,
  );

  await assert.rejects(() =>
    commissions.executeCommand(managerActor, id, {
      ...request,
      command: {
        type: "assign",
        artistId: null,
        reason: { fa: "برداشتن تخصیص آزمایشی", en: "Test unassignment" },
      },
    }),
  );

  const assignedArtist = actorFor("artist-lifecycle-1", { role: "artist" });
  const otherArtist = actorFor("artist-lifecycle-2", { role: "artist" });
  assert.equal((await commissions.listWorkshop(assignedArtist)).length, 1);
  assert.deepEqual(await commissions.listWorkshop(otherArtist), []);
  await assert.rejects(() =>
    commissions.addWorkshopMessage(otherArtist, id, {
      fa: "دسترسی غیرمجاز",
      en: "Unauthorized",
    }),
  );

  const review = await commissions.executeCommand(assignedArtist, id, {
    operationId: "47b94ec3-4282-4628-babb-a826e2a8b8b2",
    expectedRevision: first.revision,
    command: { type: "start_review" },
  });
  assert.equal(review.lifecycle.phase, "review");
  assert.equal(review.revision, 2);

  // A legacy order may be in a later phase but still have no verified user
  // assignment. A manager must be able to reconcile that assignment so the
  // artist can continue to access the preserved order; the payment evidence
  // hold remains active and cannot be cleared by assignment.
  const legacyId = `legacy-assignment-${Date.now()}`;
  await dataSource.getRepository(Commission).save({
    id: legacyId,
    ownerKey: "user:legacy-customer",
    payload: { ...seedCommission(legacyId), stage: "making" },
    lifecycle: {
      ...submittedLifecycle(),
      phase: "making",
      reconciliation: ["assignment_unverified", "payment_evidence_required"],
    },
  });
  const reconciledAssignment = await commissions.executeCommand(
    managerActor,
    legacyId,
    {
      operationId: "77f84de6-d79d-4fed-9d82-b578d0527392",
      expectedRevision: 0,
      command: {
        type: "assign",
        artistId: "artist-lifecycle-1",
        reason: { fa: "تخصیص آزمایشی", en: "Test assignment" },
      },
    },
  );
  assert.equal(
    reconciledAssignment.lifecycle.assignedArtistId,
    "artist-lifecycle-1",
  );
  assert.equal(reconciledAssignment.lifecycle.blocked, true);
  assert.ok(
    reconciledAssignment.lifecycle.reconciliation.includes(
      "payment_evidence_required",
    ),
  );
  assert.equal(
    (await commissions.listWorkshop(assignedArtist)).some(
      (item) => item.id === legacyId,
    ),
    true,
  );
});

test("customer cancellation is owner-scoped and does not rely on client payment flags", async () => {
  const id = `lifecycle-cancel-${Date.now()}`;
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: "user:cancel-owner",
    payload: { ...seedCommission(id), stage: "design_submitted" },
    lifecycle: submittedLifecycle(),
  });
  const stranger = actorFor("cancel-stranger");
  const owner = actorFor("cancel-owner");
  const request: CommissionCommandRequest = {
    operationId: "4f66c3a9-35b3-4f82-988d-0e91a4a6d53d",
    expectedRevision: 0,
    command: { type: "cancel" },
  };
  await assert.rejects(() => commissions.executeCommand(stranger, id, request));
  const result = await commissions.executeCommand(owner, id, request);
  assert.equal(result.lifecycle.phase, "cancelled");
  assert.equal(result.lifecycle.revision, 1);
});

test("customer cannot cancel after server-recorded payment evidence", async () => {
  const id = `lifecycle-cancel-paid-${Date.now()}`;
  const lifecycle = {
    ...submittedLifecycle(),
    phase: "deposit" as const,
    depositStatus: "verified" as const,
    blocked: false,
    reconciliation: [],
  };
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: "user:cancel-paid-owner",
    payload: { ...seedCommission(id), stage: "approval_deposit" },
    lifecycle,
  });
  await assert.rejects(() =>
    commissions.executeCommand(actorFor("cancel-paid-owner"), id, {
      operationId: "28483b17-9905-430d-8fe1-76d2d78a9e3b",
      expectedRevision: 0,
      command: { type: "cancel" },
    }),
  );
  assert.equal((await readRow(id)).stage, "approval_deposit");
});

test("finance-only receipt review requires persisted accepted-quote evidence and is idempotent", async () => {
  const id = `finance-approve-${Date.now()}`;
  const lifecycle: CommissionLifecycle = {
    ...submittedLifecycle("artist-lifecycle-1"),
    phase: "deposit",
    specificationRevision: 1,
    acceptedSpecificationRevision: 1,
    quoteRevision: 1,
    acceptedQuoteRevision: 1,
    blocked: false,
    reconciliation: [],
  };
  const payload = {
    ...seedCommission(id),
    stage: "approval_deposit" as const,
    quote: { priceToman: 10_000, depositToman: 4_000 },
    approvedSnapshot: {
      approvedAt: Date.now(),
      quote: { priceToman: 10_000, depositToman: 4_000 },
    },
    // Forged client-era payment flags are deliberately present. They are
    // neither proof nor input to the normalized evidence workflow.
    payments: [{ kind: "deposit", status: "paid", amountToman: 99_000 }],
  };
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: "user:finance-customer",
    payload,
    lifecycle,
  });
  const customer = actorFor("finance-customer");
  const finance = actorFor("finance-1", {
    role: "admin",
    adminRole: "finance",
  });
  const customerRequest = {
    operationId: "64790db2-7354-49e3-8684-e303e8c27d5c",
    expectedRevision: 0,
    kind: "deposit" as const,
    receiptImage: receiptPng(),
    amountToman: 99_000,
  };

  const evidence = await commissions.submitPaymentEvidence(
    customer,
    id,
    customerRequest,
  );
  const submissionRetry = await commissions.submitPaymentEvidence(
    customer,
    id,
    customerRequest,
  );
  assert.deepEqual(submissionRetry, evidence);
  assert.equal(evidence.amountToman, 4_000);
  assert.equal(evidence.status, "pending_review");
  assert.equal("receiptImage" in evidence, false);
  const savedPayload = await readRow(id);
  assert.equal((savedPayload.payments[0] as { status: string }).status, "paid");

  await assert.rejects(() => commissions.listPaymentEvidence(managerActor, id));
  await assert.rejects(() =>
    commissions.listFinanceReceipts(managerActor, {
      status: "pending_review",
      kind: "deposit",
      commissionId: id,
    }),
  );
  const evidenceRows = await commissions.listPaymentEvidence(finance, id);
  assert.equal(evidenceRows.length, 1);
  assert.equal(evidenceRows[0]!.receiptImage, customerRequest.receiptImage);
  const financeQueue = await commissions.listFinanceReceipts(finance, {
    status: "pending_review",
    kind: "deposit",
    commissionId: id,
  });
  assert.equal(financeQueue.length, 1);
  assert.equal(financeQueue[0]!.commissionId, id);
  assert.equal(financeQueue[0]!.status, "pending_review");
  assert.equal(
    (
      await commissions.listFinanceReceipts(finance, {
        status: "verified",
        commissionId: id,
      })
    ).length,
    0,
  );
  assert.equal((await commissions.listAll(finance)).length > 0, true);
  await assert.rejects(() => commissions.beginReview(finance, id));
  const unauthorizedReview = {
    operationId: "5cdb25d8-11db-47c6-8a5d-af2b25081f41",
    expectedRevision: 1,
    decision: "approve" as const,
  };
  for (const role of ["manager", "editor", "viewer"] as const) {
    const actor = actorFor(`${role}-finance-negative`, {
      role: "admin",
      adminRole: role,
    });
    await assert.rejects(() => commissions.listPaymentEvidence(actor, id));
    await assert.rejects(() =>
      commissions.reviewPaymentEvidence(
        actor,
        id,
        evidence.id,
        unauthorizedReview,
      ),
    );
  }
  await assert.rejects(() => commissions.listPaymentEvidence(customer, id));
  await assert.rejects(() =>
    commissions.reviewPaymentEvidence(
      customer,
      id,
      evidence.id,
      unauthorizedReview,
    ),
  );

  const duplicateId = `finance-duplicate-${Date.now()}`;
  await dataSource.getRepository(Commission).save({
    id: duplicateId,
    ownerKey: "user:duplicate-customer",
    payload: {
      ...seedCommission(duplicateId),
      stage: "approval_deposit",
      approvedSnapshot: {
        approvedAt: Date.now(),
        quote: { priceToman: 10_000, depositToman: 4_000 },
      },
    },
    lifecycle: { ...lifecycle, revision: 0 },
  });
  await assert.rejects(() =>
    commissions.submitPaymentEvidence(
      actorFor("duplicate-customer"),
      duplicateId,
      {
        operationId: "026e4f9d-3291-4efb-8647-e4fb8a8591d5",
        expectedRevision: 0,
        kind: "deposit",
        receiptImage: customerRequest.receiptImage,
      },
    ),
  );

  const managerReview = {
    operationId: "3fcf4af5-a038-44ac-a5bb-01113eac40be",
    expectedRevision: 1,
    decision: "approve" as const,
  };
  await assert.rejects(() =>
    commissions.reviewPaymentEvidence(
      managerActor,
      id,
      evidence.id,
      managerReview,
    ),
  );

  const staleReview = {
    ...managerReview,
    operationId: "5c427f73-676d-4c64-bf93-1359b92f4b52",
    expectedRevision: 0,
  };
  await assert.rejects(() =>
    commissions.reviewPaymentEvidence(finance, id, evidence.id, staleReview),
  );

  const review = {
    ...managerReview,
    operationId: "3fcf4af5-a038-44ac-a5bb-01113eac40be",
  };
  const [approved, retry] = await Promise.all([
    commissions.reviewPaymentEvidence(finance, id, evidence.id, review),
    commissions.reviewPaymentEvidence(finance, id, evidence.id, review),
  ]);
  assert.deepEqual(retry, approved);
  assert.equal(approved.status, "verified");
  assert.equal(approved.lifecycle.depositStatus, "verified");
  assert.equal(approved.lifecycle.phase, "deposit");
  assert.equal(
    (await readRow(id)).stage,
    "approval_deposit",
    "manual receipt review does not advance manufacturing or settlement",
  );
  const persisted = await dataSource
    .getRepository(CommissionPaymentEvidence)
    .findOneByOrFail({ id: evidence.id });
  assert.equal(persisted.audit.length, 2);
  assert.equal(persisted.audit[1]?.action, "receipt_verified");
  assert.equal(persisted.reviewedBy, "user:finance-1");
  await assert.rejects(() =>
    commissions.reviewPaymentEvidence(finance, id, evidence.id, {
      ...review,
      operationId: "16f019e8-bef1-41c5-9ed8-c7f332d25dd5",
    }),
  );
});

test("receipt rejection is audited and cannot be forged across commissions", async () => {
  const id = `finance-reject-${Date.now()}`;
  const lifecycle: CommissionLifecycle = {
    ...submittedLifecycle("artist-lifecycle-1"),
    phase: "balance",
    specificationRevision: 1,
    acceptedSpecificationRevision: 1,
    quoteRevision: 2,
    acceptedQuoteRevision: 2,
    blocked: false,
    reconciliation: [],
  };
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: "user:reject-customer",
    payload: {
      ...seedCommission(id),
      stage: "reveal",
      approvedSnapshot: {
        approvedAt: Date.now(),
        quote: { priceToman: 10_000, depositToman: 4_000 },
      },
    },
    lifecycle,
  });
  const customer = actorFor("reject-customer");
  const finance = actorFor("finance-2", {
    role: "admin",
    adminRole: "finance",
  });
  const evidence = await commissions.submitPaymentEvidence(customer, id, {
    operationId: "30d094f3-38ca-42a8-9194-47a22ab39489",
    expectedRevision: 0,
    kind: "balance",
    receiptImage: receiptPng(),
  });
  const wrongCommission = `finance-other-${Date.now()}`;
  await assert.rejects(() =>
    commissions.reviewPaymentEvidence(finance, wrongCommission, evidence.id, {
      operationId: "a3033af5-4afe-4131-950e-60cfd086493a",
      expectedRevision: 1,
      decision: "reject",
      reason: { fa: "رسید معتبر نیست", en: "Invalid receipt" },
    }),
  );
  await assert.rejects(() =>
    commissions.reviewPaymentEvidence(finance, id, evidence.id, {
      operationId: "a3033af5-4afe-4131-950e-60cfd086493a",
      expectedRevision: 1,
      decision: "reject",
    }),
  );
  const rejected = await commissions.reviewPaymentEvidence(
    finance,
    id,
    evidence.id,
    {
      operationId: "a3033af5-4afe-4131-950e-60cfd086493a",
      expectedRevision: 1,
      decision: "reject",
      reason: { fa: "رسید معتبر نیست", en: "Invalid receipt" },
    },
  );
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.lifecycle.balanceStatus, "rejected");
  assert.equal(rejected.lifecycle.phase, "balance");
  const persisted = await dataSource
    .getRepository(CommissionPaymentEvidence)
    .findOneByOrFail({ id: evidence.id });
  assert.equal(persisted.reviewedBy, "user:finance-2");
  assert.deepEqual(persisted.rejectionReason, {
    fa: "رسید معتبر نیست",
    en: "Invalid receipt",
  });
  assert.equal(persisted.audit[1]?.action, "receipt_rejected");
});

test("receipt submission rejects unaccepted quotes and invalid images", async () => {
  const id = `finance-submit-invalid-${Date.now()}`;
  const customer = actorFor("receipt-invalid-customer");
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: "user:receipt-invalid-customer",
    payload: {
      ...seedCommission(id),
      stage: "approval_deposit",
      quote: { priceToman: 20_000, depositToman: 2_000 },
      payments: [{ status: "paid", amountToman: 99_000 }],
    },
    lifecycle: {
      ...submittedLifecycle("artist-lifecycle-1"),
      phase: "deposit",
      blocked: false,
      reconciliation: [],
    },
  });
  await assert.rejects(() =>
    commissions.submitPaymentEvidence(customer, id, {
      operationId: "51e089bb-6fc5-4456-9919-5e00d9d97a6e",
      expectedRevision: 0,
      kind: "deposit",
      receiptImage: "data:image/png;base64,Zm9v",
    }),
  );
  await assert.rejects(() =>
    commissions.submitPaymentEvidence(customer, id, {
      operationId: "b1cbcb7f-19d6-4bfc-bf8f-eec3fa120fc0",
      expectedRevision: 0,
      kind: "deposit",
      receiptImage: receiptPng(),
    }),
  );
});
