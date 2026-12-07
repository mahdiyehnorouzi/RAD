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
import { Commission } from "../database/entities";
import { CommissionsService } from "./commissions.service";
import type { IdentityService } from "../common/identity.service";
import type { NoticesService } from "../notices/notices.service";
import type { MakingCommission } from "./commission.types";
import type { Actor } from "../common/identity";

const manager: Actor = {
  user: {
    id: "manager-1",
    name: "Manager",
    email: null,
    phone: null,
    role: "admin",
    adminRole: "manager",
  },
  guestId: "manager-guest",
};

/**
 * DB-backed coverage for the lost-update race fixed in
 * `CommissionsService.mutateCommission`: every write here used to be
 * read -> compute `next` in JS -> blind update(), with no lock or version
 * check, so two concurrent writers (two admins, or an admin and the
 * customer) could silently clobber each other's message/stage/audit
 * entry. Uses a real, ephemeral embedded Postgres — the race only shows
 * up against real row-level timing, not an in-memory stub.
 */
function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

let dataSource: DataSource;
let pg: EmbeddedPostgres;
let databaseDir: string;
let commissions: CommissionsService;

before(async () => {
  databaseDir = mkdtempSync(path.join(tmpdir(), "rad-commissions-"));
  const port = await freePort();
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

  const notices = {
    createForOwner: async () => {},
  } as unknown as NoticesService;
  commissions = new CommissionsService(
    dataSource.getRepository(Commission),
    {
      key: (actor: Actor) => `user:${actor.user!.id}`,
    } as unknown as IdentityService,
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
    stage: "design_submitted",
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

test("two concurrent artist messages on the same commission both survive (no lost update)", async () => {
  const id = `race-${Date.now()}`;
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: "user:test-customer",
    payload: seedCommission(id),
  });

  await Promise.all([
    commissions.addArtistMessage(manager, id, {
      fa: "پیام اول",
      en: "First message",
    }),
    commissions.addArtistMessage(manager, id, {
      fa: "پیام دوم",
      en: "Second message",
    }),
  ]);

  const row = await dataSource
    .getRepository(Commission)
    .findOneOrFail({ where: { id } });
  const payload = row.payload as MakingCommission;
  assert.equal(
    payload.messages.length,
    2,
    "both concurrent messages must be present - neither should have been silently overwritten",
  );
  const bodies = payload.messages.map((message) => message.body.en).sort();
  assert.deepEqual(bodies, ["First message", "Second message"]);
});

test("a concurrent admin decide() and artist message both land", async () => {
  const id = `race-decide-${Date.now()}`;
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: "user:test-customer",
    payload: seedCommission(id),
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
      revision: 0,
    },
  });

  await Promise.all([
    commissions.addArtistMessage(manager, id, {
      fa: "یادداشت داخلی",
      en: "Internal note",
    }),
    commissions.beginReview(manager, id),
  ]);

  const row = await dataSource
    .getRepository(Commission)
    .findOneOrFail({ where: { id } });
  const payload = row.payload as MakingCommission;
  assert.equal(
    payload.messages.length,
    1,
    "the concurrent message must survive",
  );
  assert.equal(
    payload.stage,
    "feasibility",
    "beginReview's stage change must also survive, not be overwritten by the message write",
  );
});

test("specification and quote acceptance serialize into an immutable deposit agreement without verifying payment", async () => {
  const id = `negotiation-${Date.now()}`;
  const lifecycle = {
    version: 1 as const,
    phase: "review" as const,
    assignedArtistId: "artist-1",
    specificationRevision: 0,
    acceptedSpecificationRevision: null,
    quoteRevision: 0,
    acceptedQuoteRevision: null,
    depositStatus: "pending" as const,
    balanceStatus: "pending" as const,
    shipmentStatus: "not_ready" as const,
    blocked: false,
    reconciliation: [],
    revision: 0,
  };
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: "user:test-customer",
    payload: seedCommission(id),
    lifecycle,
  });
  const operation = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const submitted = await commissions.executeNegotiation(manager, id, {
    operationId: operation(1),
    expectedRevision: 0,
    command: {
      type: "submit_specification",
      fields: { concept: "Bowl", dimensions: "20cm", material: "Stoneware" },
    },
  });
  assert.equal(
    (submitted as { lifecycle: { specificationRevision: number } }).lifecycle
      .specificationRevision,
    1,
  );
  const customer = {
    user: {
      id: "test-customer",
      name: "Customer",
      email: null,
      phone: null,
      role: "customer" as const,
    },
    guestId: "customer",
  };
  const acceptedSpec = await commissions.executeNegotiation(customer, id, {
    operationId: operation(2),
    expectedRevision: 1,
    command: { type: "decide_specification", revision: 1, decision: "accept" },
  });
  assert.equal(
    (acceptedSpec as { lifecycle: { acceptedSpecificationRevision: number } })
      .lifecycle.acceptedSpecificationRevision,
    1,
  );
  const quote = await commissions.executeNegotiation(manager, id, {
    operationId: operation(3),
    expectedRevision: 2,
    command: {
      type: "submit_quote",
      specificationRevision: 1,
      artworkAmount: 2_000_000,
      depositAmount: 1_000_000,
      shippingAmount: 100_000,
      shippingTerms: null,
      productionDays: 30,
      deliveryWindow: "30 days",
      validUntil: Date.now() + 60_000,
    },
  });
  assert.equal(
    (quote as { lifecycle: { quoteRevision: number } }).lifecycle.quoteRevision,
    1,
  );
  const acceptedQuote = await commissions.executeNegotiation(customer, id, {
    operationId: operation(4),
    expectedRevision: 3,
    command: { type: "decide_quote", revision: 1, decision: "accept" },
  });
  const acceptedLifecycle = (
    acceptedQuote as {
      lifecycle: {
        phase: string;
        acceptedQuoteRevision: number;
        depositStatus: string;
      };
    }
  ).lifecycle;
  assert.equal(acceptedLifecycle.phase, "deposit");
  assert.equal(acceptedLifecycle.acceptedQuoteRevision, 1);
  assert.equal(acceptedLifecycle.depositStatus, "pending");
  const saved = await dataSource
    .getRepository(Commission)
    .findOneOrFail({ where: { id } });
  const payload = saved.payload as MakingCommission;
  assert.equal(payload.quotes?.[0]?.status, "accepted");
  assert.equal(
    (payload.approvedSnapshot as { quote: { priceToman: number } }).quote
      .priceToman,
    210_000,
  );
  assert.equal(payload.payments.length, 0);
  const retriedAcceptance = await commissions.executeNegotiation(customer, id, {
    operationId: operation(4),
    expectedRevision: 3,
    command: { type: "decide_quote", revision: 1, decision: "accept" },
  });
  assert.equal(
    (retriedAcceptance as { lifecycle: { acceptedQuoteRevision: number } })
      .lifecycle.acceptedQuoteRevision,
    1,
    "a retry with the same operation id returns the first accepted result",
  );
});

test("negotiation rejects a stale quote revision and foreign customer acceptance", async () => {
  const id = `negotiation-guard-${Date.now()}`;
  const lifecycle = {
    version: 1 as const,
    phase: "quote" as const,
    assignedArtistId: "artist-1",
    specificationRevision: 1,
    acceptedSpecificationRevision: 1,
    quoteRevision: 1,
    acceptedQuoteRevision: null,
    depositStatus: "pending" as const,
    balanceStatus: "pending" as const,
    shipmentStatus: "not_ready" as const,
    blocked: false,
    reconciliation: [],
    revision: 7,
  };
  const payload = seedCommission(id) as MakingCommission;
  payload.specifications = [
    {
      revision: 1,
      fields: { concept: "Bowl" },
      status: "accepted",
      authorId: "artist-1",
      submittedAt: Date.now(),
      decisions: [],
    },
  ];
  payload.quotes = [
    {
      revision: 1,
      specificationRevision: 1,
      artworkAmount: 1000,
      depositAmount: 500,
      balanceAmount: 500,
      shippingAmount: 0,
      shippingTerms: null,
      totalAmount: 1000,
      currency: "IRR",
      unit: "rial",
      productionDays: 1,
      deliveryWindow: "tomorrow",
      validUntil: Date.now() + 60_000,
      status: "pending",
      authorId: "artist-1",
      submittedAt: Date.now(),
      decisions: [],
    },
  ];
  await dataSource
    .getRepository(Commission)
    .save({ id, ownerKey: "user:test-customer", payload, lifecycle });
  const foreign = {
    user: {
      id: "intruder",
      name: "Intruder",
      email: null,
      phone: null,
      role: "customer" as const,
    },
    guestId: "intruder",
  };
  await assert.rejects(() =>
    commissions.executeNegotiation(foreign, id, {
      operationId: "00000000-0000-4000-8000-000000000007",
      expectedRevision: 7,
      command: { type: "decide_quote", revision: 1, decision: "accept" },
    }),
  );
  await assert.rejects(() =>
    commissions.executeNegotiation(manager, id, {
      operationId: "00000000-0000-4000-8000-000000000008",
      expectedRevision: 6,
      command: {
        type: "submit_quote",
        specificationRevision: 1,
        artworkAmount: 1000,
        depositAmount: 500,
        shippingAmount: 0,
        shippingTerms: null,
        productionDays: 1,
        deliveryWindow: "tomorrow",
        validUntil: Date.now() + 60_000,
      },
    }),
  );
});

test("concurrent acceptance attempts cannot create conflicting snapshots", async () => {
  const id = `negotiation-race-${Date.now()}`;
  const payload = seedCommission(id) as MakingCommission;
  payload.specifications = [
    {
      revision: 1,
      fields: { concept: "Bowl" },
      status: "accepted",
      authorId: "artist-1",
      submittedAt: Date.now(),
      decisions: [],
    },
  ];
  payload.quotes = [
    {
      revision: 1,
      specificationRevision: 1,
      artworkAmount: 1000,
      depositAmount: 500,
      balanceAmount: 500,
      shippingAmount: 0,
      shippingTerms: null,
      totalAmount: 1000,
      currency: "IRR",
      unit: "rial",
      productionDays: 2,
      deliveryWindow: "two days",
      validUntil: Date.now() + 60_000,
      status: "pending",
      authorId: "artist-1",
      submittedAt: Date.now(),
      decisions: [],
    },
  ];
  await dataSource.getRepository(Commission).save({
    id,
    ownerKey: "user:test-customer",
    payload,
    lifecycle: {
      version: 1,
      phase: "quote",
      assignedArtistId: "artist-1",
      specificationRevision: 1,
      acceptedSpecificationRevision: 1,
      quoteRevision: 1,
      acceptedQuoteRevision: null,
      depositStatus: "pending",
      balanceStatus: "pending",
      shipmentStatus: "not_ready",
      blocked: false,
      reconciliation: [],
      revision: 4,
    },
  });
  const customer = {
    user: {
      id: "test-customer",
      name: "Customer",
      email: null,
      phone: null,
      role: "customer" as const,
    },
    guestId: "customer",
  };
  const attempts = await Promise.allSettled(
    [10, 11].map((operation) =>
      commissions.executeNegotiation(customer, id, {
        operationId: `00000000-0000-4000-8000-${String(operation).padStart(12, "0")}`,
        expectedRevision: 4,
        command: { type: "decide_quote", revision: 1, decision: "accept" },
      }),
    ),
  );
  assert.equal(
    attempts.filter((attempt) => attempt.status === "fulfilled").length,
    1,
  );
  const saved = await dataSource
    .getRepository(Commission)
    .findOneOrFail({ where: { id } });
  const storedPayload = saved.payload as MakingCommission;
  assert.equal(saved.lifecycle?.acceptedQuoteRevision, 1);
  assert.equal(saved.lifecycle?.phase, "deposit");
  assert.equal(
    storedPayload.quotes?.filter((item) => item.status === "accepted").length,
    1,
  );
  assert.ok(storedPayload.approvedSnapshot);
});
