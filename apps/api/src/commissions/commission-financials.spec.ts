import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateCommissionFinancialSummary,
  payableCommissionAmount,
} from "./commission-financials";

const agreement = {
  quoteRevision: 4,
  totalToman: 10_000_000,
  depositToman: 3_000_000,
};

test("commission financial projection only counts verified events and accounts for refunds", () => {
  const summary = calculateCommissionFinancialSummary(agreement, [
    { eventType: "payment_verified", kind: "deposit", amountToman: 3_000_000 },
    { eventType: "payment_verified", kind: "balance", amountToman: 7_000_000 },
    { eventType: "refund_completed", kind: "balance", amountToman: 1_000_000 },
  ]);
  assert.equal(summary.verifiedDepositToman, 3_000_000);
  assert.equal(summary.outstandingToman, 1_000_000);
  assert.equal(summary.productionAllowed, true);
  assert.equal(summary.shippingAllowed, false);
});

test("commission financial projection blocks production until verified deposit and shipping until fully settled", () => {
  const summary = calculateCommissionFinancialSummary(agreement, [
    { eventType: "payment_verified", kind: "balance", amountToman: 7_000_000 },
  ]);
  assert.equal(summary.productionAllowed, false);
  assert.equal(summary.shippingAllowed, false);
});

test("excess collection remains visible and requires reconciliation", () => {
  const summary = calculateCommissionFinancialSummary(agreement, [
    { eventType: "payment_verified", kind: "deposit", amountToman: 3_000_000 },
    { eventType: "payment_verified", kind: "balance", amountToman: 7_500_000 },
  ]);
  assert.equal(summary.requiresReconciliation, true);
  assert.equal(summary.fullySettled, false);
  assert.equal(summary.shippingAllowed, false);
});

test("an accepted price increase is collectible without treating the extra balance as overpayment", () => {
  const summary = calculateCommissionFinancialSummary(agreement, [
    { eventType: "payment_verified", kind: "deposit", amountToman: 3_000_000 },
    {
      eventType: "adjustment",
      kind: "adjustment",
      amountToman: 1_000_000,
      details: { direction: "increase_outstanding" },
    },
    { eventType: "payment_verified", kind: "balance", amountToman: 8_000_000 },
  ]);
  assert.equal(summary.totalToman, 10_000_000);
  assert.equal(summary.outstandingToman, 0);
  assert.equal(summary.requiresReconciliation, false);
  assert.equal(summary.fullySettled, true);
  assert.equal(summary.shippingAllowed, true);
});

test("card settlement amount follows the ledger after a deposit refund", () => {
  const summary = calculateCommissionFinancialSummary(agreement, [
    { eventType: "payment_verified", kind: "deposit", amountToman: 3_000_000 },
    { eventType: "refund_completed", kind: "deposit", amountToman: 500_000 },
  ]);
  assert.equal(payableCommissionAmount(agreement, summary, "deposit"), 500_000);
  assert.equal(
    payableCommissionAmount(agreement, summary, "balance"),
    7_500_000,
  );
  assert.equal(summary.productionAllowed, false);
});
