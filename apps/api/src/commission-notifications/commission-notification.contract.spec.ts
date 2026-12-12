import assert from "node:assert/strict";
import test from "node:test";
import { absoluteLink, commissionPath } from "./commission-notification.links";
import { dueSlaActions } from "./commission-sla";
import { COMMISSION_TEMPLATES, templateByKey } from "./const/templates";
import { recipientsForNotice } from "./notice-map";

const lifecycle = {
  version: 1 as const,
  phase: "submitted" as const,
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
  revision: 1,
};

test("templates keep proposed copy and do not embed provider body ids", () => {
  const registered = templateByKey("commission.registered.customer");
  assert.equal(registered?.version, 1);
  assert.match(registered?.text ?? "", /سفارشت ثبت شد/);
  assert.equal(templateByKey("commission.quote.accepted")?.financial, false);
  assert.match(
    templateByKey("commission.quote.accepted")?.text ?? "",
    /پول نیست/,
  );
  assert.equal(templateByKey("commission.deposit.verified")?.financial, true);
  assert.equal(
    templateByKey("commission.reassigned.previous")?.includeLink,
    false,
  );
  assert.equal(
    COMMISSION_TEMPLATES.some((item) =>
      /bodyId|username|password/i.test(item.text),
    ),
    false,
  );
});

test("links stay on the configured origin and former artists get none", () => {
  assert.equal(
    absoluteLink("https://rad.example", "/fa/making/order-1"),
    "https://rad.example/fa/making/order-1",
  );
  assert.equal(
    absoluteLink("https://rad.example", "https://evil.example/fa/making/1"),
    "",
  );
  assert.equal(
    absoluteLink("https://user:pass@rad.example", "/fa/making/1"),
    "",
  );
  assert.equal(
    commissionPath({ role: "artist_former", commissionId: "order-1" }),
    null,
  );
  assert.equal(
    commissionPath({ role: "customer", commissionId: "order-1", locale: "en" }),
    "/en/making/order-1",
  );
});

test("artist response is due after 24 hours and stops once the phase moves on", () => {
  const createdAt = 0;
  const due = dueSlaActions({
    now: 24 * 60 * 60 * 1000,
    lifecycle,
    createdAt,
    ownerUserId: "customer-1",
    quoteValidUntil: null,
    quoteStatus: null,
    productionStarted: false,
    completionAt: null,
    blockingDispute: false,
    paused: false,
    config: {
      responseMs: 24 * 60 * 60 * 1000,
      cooldownMs: 24 * 60 * 60 * 1000,
      escalationMs: 24 * 60 * 60 * 1000,
    },
  });
  assert.ok(due.some((item) => item.action === "artist_response"));
  const quiet = dueSlaActions({
    now: 24 * 60 * 60 * 1000,
    lifecycle: { ...lifecycle, phase: "quote" },
    createdAt,
    ownerUserId: "customer-1",
    quoteValidUntil: 72 * 60 * 60 * 1000,
    quoteStatus: "pending",
    productionStarted: false,
    completionAt: null,
    blockingDispute: false,
    paused: false,
    config: {
      responseMs: 24 * 60 * 60 * 1000,
      cooldownMs: 24 * 60 * 60 * 1000,
      escalationMs: 24 * 60 * 60 * 1000,
    },
  });
  assert.equal(
    quiet.some((item) => item.action === "artist_response"),
    false,
  );
});

test("quote expiry uses the stored deadline and a pause sends nothing", () => {
  const expired = dueSlaActions({
    now: 100,
    lifecycle: { ...lifecycle, phase: "quote" },
    createdAt: 0,
    ownerUserId: "customer-1",
    quoteValidUntil: 50,
    quoteStatus: "pending",
    productionStarted: false,
    completionAt: null,
    blockingDispute: false,
    paused: false,
    config: { responseMs: 1000, cooldownMs: 1000, escalationMs: 1000 },
  });
  assert.equal(expired[0]?.templateKey, "commission.quote.expired");
  const paused = dueSlaActions({
    now: 100,
    lifecycle: { ...lifecycle, phase: "quote", blocked: true },
    createdAt: 0,
    ownerUserId: "customer-1",
    quoteValidUntil: 50,
    quoteStatus: "pending",
    productionStarted: false,
    completionAt: null,
    blockingDispute: true,
    paused: true,
    config: { responseMs: 1000, cooldownMs: 1000, escalationMs: 1000 },
  });
  assert.deepEqual(paused, []);
});

test("receipt review reaches finance and not the customer", () => {
  const recipients = recipientsForNotice({
    kind: "commission_receipt_submitted",
    targets: { customer: true, artist: true, finance: true },
    ownerUserId: "customer-1",
    artistId: "artist-1",
  });
  assert.deepEqual(
    recipients.map((item) => item.role),
    ["finance"],
  );
});

test("internal progress does not become a customer SMS", () => {
  const recipients = recipientsForNotice({
    kind: "commission_production_progress",
    targets: { artist: true },
    ownerUserId: "customer-1",
    artistId: "artist-1",
  });
  assert.deepEqual(recipients, []);
});
