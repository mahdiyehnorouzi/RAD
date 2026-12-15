import assert from "node:assert/strict";
import { test } from "node:test";
import type { CommissionLifecycle } from "./commission-lifecycle";
import {
  customerMoney,
  presentCustomerCommission,
} from "./commission-customer-presentation";

function life(
  patch: Partial<CommissionLifecycle> & Pick<CommissionLifecycle, "phase">,
): CommissionLifecycle {
  return {
    version: 1,
    assignedArtistId: "artist-1",
    specificationRevision: 1,
    acceptedSpecificationRevision: 1,
    quoteRevision: 1,
    acceptedQuoteRevision: 1,
    depositStatus: "verified",
    balanceStatus: "pending",
    shipmentStatus: "not_ready",
    blocked: false,
    reconciliation: [],
    revision: 4,
    ...patch,
  };
}

test("production never renders the deposit milestone", () => {
  const view = presentCustomerCommission({
    lifecycle: life({ phase: "making", depositStatus: "verified" }),
    legacyStage: "approval_deposit",
  });
  assert.equal(view.index, 5);
  assert.equal(view.id, "production");
  assert.equal(view.heading.fa, "اثرت داره شکل می‌گیره");
  assert.equal(view.label.fa, "ساخت اثر");
  assert.equal(view.depositVerified, true);
  assert.ok(!view.completed.includes("production"));
  assert.ok(view.upcoming.includes("reveal"));
});

test("artwork reveal uses the reveal milestone", () => {
  const view = presentCustomerCommission({
    lifecycle: life({ phase: "balance", balanceStatus: "pending" }),
    legacyStage: "approval_deposit",
  });
  assert.equal(view.index, 6);
  assert.equal(view.heading.fa, "بالاخره وقت دیدنشه!");
  assert.equal(view.primaryAction, "pay_balance");
});

test("shipment does not render the deposit milestone", () => {
  const view = presentCustomerCommission({
    lifecycle: life({
      phase: "fulfillment",
      shipmentStatus: "dispatched",
      balanceStatus: "verified",
    }),
    legacyStage: "approval_deposit",
  });
  assert.equal(view.index, 7);
  assert.equal(view.heading.fa, "اثر ارسال شد");
  assert.equal(view.primaryAction, null);
  assert.ok(view.notices.includes("dispatched"));
});

test("a packed order is not labelled dispatched", () => {
  const view = presentCustomerCommission({
    lifecycle: life({
      phase: "fulfillment",
      shipmentStatus: "ready",
      balanceStatus: "verified",
    }),
  });
  assert.equal(view.heading.fa, "آماده ارسال");
  assert.equal(view.notices.includes("dispatched"), false);
});

test("completed orders use the completed state", () => {
  const view = presentCustomerCommission({
    lifecycle: life({
      phase: "delivered",
      shipmentStatus: "delivered",
      balanceStatus: "verified",
    }),
    legacyStage: "approval_deposit",
  });
  assert.equal(view.index, 8);
  assert.equal(view.heading.fa, "این داستانِ رَد تو بود.");
  assert.ok(view.notices.includes("completed"));
  assert.equal(view.primaryAction, null);
});

test("a pending receipt is not a verified payment", () => {
  const money = customerMoney({
    totalToman: 10000,
    depositToman: 4000,
    depositStatus: "under_review",
    balanceStatus: "pending",
  });
  assert.equal(money.depositVerified, false);
  assert.equal(money.verifiedToman, 0);
  assert.equal(money.outstandingToman, 10000);
  assert.equal(money.receiptPending, true);
  const view = presentCustomerCommission({
    lifecycle: life({
      phase: "deposit",
      depositStatus: "under_review",
      balanceStatus: "pending",
      acceptedQuoteRevision: 1,
    }),
  });
  assert.equal(view.depositVerified, false);
  assert.equal(view.primaryAction, null);
  assert.equal(view.responsible, "finance");
});

test("verified deposit counts and does not ask for another deposit", () => {
  const money = customerMoney({
    totalToman: 10000,
    depositToman: 4000,
    depositStatus: "verified",
    balanceStatus: "pending",
  });
  assert.equal(money.verifiedToman, 4000);
  assert.equal(money.outstandingToman, 6000);
  const view = presentCustomerCommission({
    lifecycle: life({ phase: "deposit", depositStatus: "verified" }),
  });
  assert.equal(view.primaryAction, null);
});

test("delay and dispute do not reset progress", () => {
  const delayed = presentCustomerCommission({
    lifecycle: life({ phase: "making" }),
    legacyStage: "approval_deposit",
    production: "delayed",
    dispute: true,
  });
  assert.equal(delayed.index, 5);
  assert.ok(delayed.notices.includes("production_delayed"));
  assert.ok(delayed.notices.includes("dispute"));
  assert.ok(delayed.completed.includes("deposit"));
  const disputed = presentCustomerCommission({
    lifecycle: life({ phase: "balance", balanceStatus: "pending" }),
    dispute: true,
    refund: "pending",
  });
  assert.equal(disputed.index, 6);
  assert.ok(disputed.notices.includes("refund_pending"));
  assert.ok(disputed.completed.includes("production"));
});

test("reconciliation does not move the milestone backwards", () => {
  const view = presentCustomerCommission({
    lifecycle: life({
      phase: "fulfillment",
      shipmentStatus: "not_ready",
      blocked: true,
      reconciliation: ["bank_mismatch"],
      balanceStatus: "verified",
    }),
  });
  assert.equal(view.index, 7);
  assert.ok(view.notices.includes("reconciliation"));
  assert.equal(view.id, "shipment");
});

test("each customer milestone maps from the persisted phase", () => {
  const cases: Array<[CommissionLifecycle["phase"], number, string]> = [
    ["submitted", 1, "ثبت سفارش"],
    ["review", 2, "بررسی و گفتگو"],
    ["quote", 3, "توافق نهایی"],
    ["deposit", 4, "پیش‌پرداخت"],
    ["making", 5, "ساخت اثر"],
    ["balance", 6, "رونمایی و تسویه"],
    ["fulfillment", 7, "آماده‌سازی و ارسال"],
    ["delivered", 8, "تحویل اثر"],
  ];
  for (const [phase, index, label] of cases) {
    const view = presentCustomerCommission({
      lifecycle: life({
        phase,
        assignedArtistId: phase === "submitted" ? null : "artist-1",
        depositStatus: phase === "deposit" ? "pending" : "verified",
        balanceStatus: "pending",
        shipmentStatus: "not_ready",
      }),
      pendingSpecification: phase === "review",
      pendingQuote: phase === "quote",
    });
    assert.equal(view.index, index, phase);
    assert.equal(view.label.fa, label, phase);
    assert.equal(view.completed.length, index - 1);
    assert.equal(view.upcoming.length, 8 - index);
  }
});

test("quote review and deposit payment are the customer actions", () => {
  const quote = presentCustomerCommission({
    lifecycle: life({
      phase: "quote",
      depositStatus: "pending",
      acceptedQuoteRevision: null,
    }),
    pendingQuote: true,
  });
  assert.equal(quote.primaryAction, "review_quote");
  assert.equal(quote.heading.fa, "پیشنهاد ساخت اثرت آماده‌ست");
  const deposit = presentCustomerCommission({
    lifecycle: life({ phase: "deposit", depositStatus: "pending" }),
  });
  assert.equal(deposit.primaryAction, "pay_deposit");
  assert.equal(deposit.heading.fa, "یه قدم مونده تا شروع ساخت");
});

test("address confirmation is separate from dispatch", () => {
  const packing = presentCustomerCommission({
    lifecycle: life({
      phase: "fulfillment",
      shipmentStatus: "not_ready",
      balanceStatus: "verified",
    }),
  });
  assert.equal(packing.primaryAction, "confirm_address");
  assert.equal(packing.notices.includes("dispatched"), false);
});

test("blocked or disputed orders do not advertise prohibited customer actions", () => {
  for (const phase of ["deposit", "balance", "fulfillment"] as const) {
    const view = presentCustomerCommission({
      lifecycle: life({
        phase,
        blocked: true,
        depositStatus: "pending",
        balanceStatus: "pending",
      }),
    });
    assert.equal(view.primaryAction, null);
    assert.ok(view.notices.includes("reconciliation"));
  }
  const disputed = presentCustomerCommission({
    lifecycle: life({ phase: "balance", balanceStatus: "pending" }),
    dispute: true,
  });
  assert.equal(disputed.primaryAction, null);
  assert.equal(disputed.index, 6);
});

test("cancelled and legacy completed orders have truthful terminal copy", () => {
  const cancelled = presentCustomerCommission({
    lifecycle: life({ phase: "cancelled" }),
  });
  assert.equal(cancelled.primaryAction, null);
  assert.equal(cancelled.responsible, "none");
  assert.equal(cancelled.heading.en, "This order was cancelled");

  const completed = presentCustomerCommission({ legacyStage: "complete" });
  assert.equal(completed.primaryAction, null);
  assert.ok(completed.notices.includes("completed"));
});
