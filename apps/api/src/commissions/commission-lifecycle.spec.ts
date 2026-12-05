import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildLegacyCommissionReconciliationReport,
  classifyLegacyCommission,
} from "./commission-lifecycle";

test("legacy stages are preserved as conservative phase candidates", () => {
  const cases = {
    design_submitted: "submitted",
    feasibility: "review",
    quote: "quote",
    approval_deposit: "quote",
    making: "making",
    pre_kiln: "making",
    firing: "making",
    reveal: "balance",
    shipping: "balance",
    complete: "fulfillment",
    declined: "declined",
  } as const;
  for (const [stage, phase] of Object.entries(cases)) {
    const original = {
      stage,
      artistName: "Legacy name",
      payments: [{ status: "paid" }],
    };
    const before = structuredClone(original);
    const result = classifyLegacyCommission(original);
    assert.equal(result.lifecycle.phase, phase);
    assert.equal(result.lifecycle.assignedArtistId, null);
    assert.equal(result.lifecycle.depositStatus, "pending");
    assert.equal(result.lifecycle.balanceStatus, "pending");
    assert.equal(result.lifecycle.shipmentStatus, "not_ready");
    assert.equal(result.lifecycle.blocked, true);
    assert.deepEqual(original, before);
    assert.deepEqual(classifyLegacyCommission(original), result);
  }
});
test("unknown or malformed rows are blocked and explicitly flagged", () => {
  for (const payload of [
    null,
    [],
    {},
    { stage: "__proto__" },
    { stage: "other" },
  ]) {
    const result = classifyLegacyCommission(payload);
    assert.ok(result.reconciliation.includes("unknown_legacy_stage"));
    assert.equal(result.lifecycle.blocked, true);
  }
});

test("dry-run reports legacy phases and reconciliation flags without changing source records", () => {
  const rows = [
    {
      id: "legacy-1",
      payload: { stage: "making", payments: [{ status: "paid" }] },
    },
    { id: "legacy-2", payload: { stage: "complete" } },
    { id: "legacy-3", payload: { stage: "unrecognized" } },
  ];
  const before = structuredClone(rows);
  assert.deepEqual(buildLegacyCommissionReconciliationReport(rows), {
    mode: "dry-run",
    total: 3,
    blockedCount: 3,
    phases: { making: 1, fulfillment: 1, submitted: 1 },
    reconciliationFlags: {
      assignment_unverified: 3,
      payment_evidence_required: 2,
      legacy_payments_require_reconciliation: 1,
      shipment_evidence_required: 1,
      delivery_evidence_required: 1,
      unknown_legacy_stage: 1,
    },
  });
  assert.deepEqual(rows, before);
});
