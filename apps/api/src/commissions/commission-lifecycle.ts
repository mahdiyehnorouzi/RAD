import type { CommissionLifecycle, CommissionPhase } from "@rad/types";

/**
 * Legacy records are classified, not promoted to verified payments or delivered.
 * The original JSON payload remains untouched. Reconciliation must precede activation.
 */
export function classifyLegacyCommission(payload: unknown): {
  lifecycle: CommissionLifecycle;
  reconciliation: string[];
} {
  const record =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {};
  const phases: Record<string, CommissionPhase> = {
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
  };
  const stage = record.stage;
  const known =
    typeof stage === "string" &&
    Object.prototype.hasOwnProperty.call(phases, stage);
  const phase = known ? phases[stage as string]! : "submitted";
  const reconciliation = ["assignment_unverified"];
  if (!known) reconciliation.push("unknown_legacy_stage");
  if (stage === "approval_deposit")
    reconciliation.push("quote_acceptance_unverified");
  if (
    ["making", "pre_kiln", "firing", "reveal", "shipping", "complete"].includes(
      String(stage),
    )
  ) {
    reconciliation.push("payment_evidence_required");
  }
  if (stage === "shipping" || stage === "complete") {
    reconciliation.push("shipment_evidence_required");
  }
  if (stage === "complete") reconciliation.push("delivery_evidence_required");
  if (Array.isArray(record.payments) && record.payments.length > 0) {
    reconciliation.push("legacy_payments_require_reconciliation");
  }
  return {
    lifecycle: {
      version: 1,
      phase,
      assignedArtistId: null,
      specificationRevision: 0,
      acceptedSpecificationRevision: null,
      quoteRevision: 0,
      acceptedQuoteRevision: null,
      depositStatus: "pending",
      balanceStatus: "pending",
      shipmentStatus: "not_ready",
      blocked: true,
      reconciliation,
      revision: 0,
    },
    reconciliation,
  };
}

/** Read-only inventory report used before running the lifecycle migration. */
export function buildLegacyCommissionReconciliationReport(
  rows: Array<{ id: string; payload: unknown }>,
) {
  const phases: Partial<Record<CommissionPhase, number>> = {};
  const reconciliationFlags: Record<string, number> = {};
  let blockedCount = 0;
  for (const row of rows) {
    const classified = classifyLegacyCommission(row.payload);
    const phase = classified.lifecycle.phase;
    phases[phase] = (phases[phase] ?? 0) + 1;
    if (classified.lifecycle.blocked) blockedCount += 1;
    for (const flag of classified.reconciliation) {
      reconciliationFlags[flag] = (reconciliationFlags[flag] ?? 0) + 1;
    }
  }
  return {
    mode: "dry-run" as const,
    total: rows.length,
    blockedCount,
    phases,
    reconciliationFlags,
  };
}
