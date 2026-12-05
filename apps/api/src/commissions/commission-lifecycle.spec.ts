import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyLegacyCommission } from "./commission-lifecycle";

test("legacy stages are preserved as conservative phase candidates", () => {
  const cases = {
    design_submitted: "submitted", feasibility: "review", quote: "quote",
    approval_deposit: "quote", making: "making", pre_kiln: "making",
    firing: "making", reveal: "balance", shipping: "balance",
    complete: "fulfillment", declined: "declined",
  } as const;
  for (const [stage, phase] of Object.entries(cases)) {
    const original = { stage, artistName: "Legacy name", payments: [{ status: "paid" }] };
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
  for (const payload of [null, [], {}, { stage: "__proto__" }, { stage: "other" }]) {
    const result = classifyLegacyCommission(payload);
    assert.ok(result.reconciliation.includes("unknown_legacy_stage"));
    assert.equal(result.lifecycle.blocked, true);
  }
});
