import assert from "node:assert/strict";
import test from "node:test";
import { absoluteLink, commissionPath } from "./commission-notification.links";
import { DEFAULT_QUOTE_VALID_HOURS, dueSlaActions } from "./commission-sla";
import { COMMISSION_TEMPLATES, templateByKey } from "./const/templates";
import { dispatchTemplateKey, recipientsForNotice } from "./notice-map";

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

test("receipt submission tells the customer it is not verified and alerts finance", () => {
  const recipients = recipientsForNotice({
    kind: "commission_receipt_submitted",
    targets: { customer: true, artist: true, finance: true },
    ownerUserId: "customer-1",
    artistId: "artist-1",
  });
  assert.deepEqual(
    recipients.map((item) => item.templateKey),
    ["commission.receipt.submitted.customer", "commission.receipt.submitted"],
  );
  assert.equal(
    templateByKey("commission.receipt.submitted.customer")?.financial,
    false,
  );
  assert.match(
    templateByKey("commission.receipt.submitted.customer")?.text ?? "",
    /تأیید پرداخت نیست/,
  );
});

test("verified deposit reaches the artist and receipt upload does not", () => {
  const verified = recipientsForNotice({
    kind: "commission_deposit_verified",
    targets: { customer: true, artist: true, finance: true },
    ownerUserId: "customer-1",
    artistId: "artist-1",
  });
  assert.ok(
    verified.some(
      (item) => item.templateKey === "commission.deposit.verified.artist",
    ),
  );
  const uploaded = recipientsForNotice({
    kind: "commission_receipt_submitted",
    targets: { customer: true, finance: true },
    ownerUserId: "customer-1",
    artistId: "artist-1",
  });
  assert.equal(
    uploaded.some((item) => item.role === "artist"),
    false,
  );
});

test("delay and dispute notify the manager, and completion notifies the artist", () => {
  const delay = recipientsForNotice({
    kind: "commission_delay_reported",
    targets: { customer: true, managers: true },
    ownerUserId: "customer-1",
    artistId: "artist-1",
  });
  assert.ok(
    delay.some(
      (item) => item.templateKey === "commission.delay.reported.manager",
    ),
  );
  const dispute = recipientsForNotice({
    kind: "commission_dispute_updated",
    targets: { customer: true, artist: true, managers: true },
    ownerUserId: "customer-1",
    artistId: "artist-1",
  });
  assert.equal(dispute.filter((item) => item.role === "manager").length, 1);
  const completed = recipientsForNotice({
    kind: "commission_completed",
    targets: { customer: true, artist: true },
    ownerUserId: "customer-1",
    artistId: "artist-1",
  });
  assert.deepEqual(
    completed.map((item) => item.templateKey),
    ["commission.completed", "commission.completed.artist"],
  );
});

test("handoff and untracked shipment do not require a tracking code", () => {
  assert.equal(
    dispatchTemplateKey({ methodId: "studio_handoff", trackingNumber: null }),
    "commission.handoff",
  );
  assert.equal(
    dispatchTemplateKey({ methodId: "agreed_post", trackingNumber: null }),
    "commission.dispatched.untracked",
  );
  assert.equal(
    dispatchTemplateKey({
      methodId: "agreed_post",
      trackingNumber: "RAD1234",
    }),
    "commission.dispatched",
  );
  assert.equal(
    templateByKey("commission.handoff")?.variables.includes("trackingCode"),
    false,
  );
  assert.equal(
    templateByKey("commission.completed")?.key === "commission.dispatched",
    false,
  );
});

test("a stored quote deadline is not replaced by the 72 hour default", () => {
  assert.equal(DEFAULT_QUOTE_VALID_HOURS, 72);
  const custom = 10 * 24 * 60 * 60 * 1000;
  const due = dueSlaActions({
    now: 73 * 60 * 60 * 1000,
    lifecycle: { ...lifecycle, phase: "quote" },
    createdAt: 0,
    ownerUserId: "customer-1",
    quoteValidUntil: custom,
    quoteStatus: "pending",
    productionStarted: false,
    completionAt: null,
    blockingDispute: false,
    paused: false,
    config: { responseMs: 24 * 60 * 60 * 1000, cooldownMs: 1, escalationMs: 1 },
  });
  assert.equal(
    due.some((item) => item.templateKey === "commission.quote.expired"),
    false,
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
