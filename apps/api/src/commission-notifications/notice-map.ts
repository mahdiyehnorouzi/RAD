import type { NotificationRecipient } from "./commission-notifications.service";

type Targets = {
  customer?: boolean;
  artist?: boolean;
  finance?: boolean;
  managers?: boolean;
};

const KIND_TEMPLATES: Record<
  string,
  Partial<Record<"customer" | "artist" | "finance" | "manager", string>>
> = {
  commission_assigned: { artist: "commission.assigned.artist" },
  commission_deposit_verified: {
    customer: "commission.deposit.verified",
    artist: "commission.deposit.verified.artist",
    finance: "commission.deposit.verified",
  },
  commission_receipt_submitted: {
    customer: "commission.receipt.submitted.customer",
    finance: "commission.receipt.submitted",
  },
  commission_receipt_approved: {
    customer: "commission.receipt.approved",
    artist: "commission.deposit.verified.artist",
    finance: "commission.receipt.approved",
  },
  commission_receipt_rejected: {
    customer: "commission.receipt.rejected",
    finance: "commission.receipt.rejected",
  },
  commission_payment_reconciliation: {
    finance: "commission.payment.reconciliation",
  },
  commission_settlement_requested: {
    customer: "commission.settlement.requested",
  },
  commission_settlement_verified: {
    customer: "commission.settlement.verified",
    artist: "commission.settlement.verified",
    finance: "commission.settlement.verified",
  },
  commission_refund_updated: {
    customer: "commission.refund.pending",
    finance: "commission.refund.pending",
  },
  commission_production_started: {
    customer: "commission.production.started",
  },
  commission_production_progress: {
    customer: "commission.production.progress",
  },
  commission_feedback_requested: {
    customer: "commission.feedback.requested",
  },
  commission_delay_reported: {
    customer: "commission.delay.reported",
    manager: "commission.delay.reported.manager",
  },
  commission_change_proposed: {
    customer: "commission.amendment.requested",
  },
  commission_change_decided: {
    artist: "commission.amendment.decided",
    customer: "commission.amendment.decided",
  },
  commission_production_suspended: {
    customer: "commission.production.paused",
    artist: "commission.production.paused",
  },
  commission_remake_requested: { customer: "commission.remake.required" },
  commission_dispute_updated: {
    manager: "commission.discrepancy.reported",
    customer: "commission.discrepancy.reported",
    artist: "commission.discrepancy.reported",
  },
  commission_artwork_ready: { customer: "commission.artwork.ready" },
  commission_artwork_revealed: { customer: "commission.artwork.ready" },
  commission_packaging_completed: {},
  commission_dispatched: {
    customer: "commission.dispatched",
    artist: "commission.dispatched",
  },
  commission_delivery_confirmed: {
    customer: "commission.delivery.confirmed",
    artist: "commission.delivery.confirmed",
  },
  commission_damage_reported: {
    manager: "commission.damage.reported",
    customer: "commission.damage.reported",
  },
  commission_completed: {
    customer: "commission.completed",
    artist: "commission.completed.artist",
  },
  commission_approved: { customer: "commission.specification.accepted" },
  commission_declined: { customer: "commission.quote.expired" },
};

export function recipientsForNotice(input: {
  kind: string;
  targets: Targets;
  ownerUserId: string | null;
  artistId: string | null;
  variant?: "refund_completed" | "refund_failed" | "refund_pending";
}): NotificationRecipient[] {
  const templates = { ...(KIND_TEMPLATES[input.kind] ?? {}) };
  if (input.kind === "commission_refund_updated") {
    const key =
      input.variant === "refund_completed"
        ? "commission.refund.completed"
        : input.variant === "refund_failed"
          ? "commission.refund.failed"
          : "commission.refund.pending";
    templates.customer = key;
    templates.finance = key;
  }
  const recipients: NotificationRecipient[] = [];
  if (input.targets.customer && templates.customer && input.ownerUserId)
    recipients.push({
      userId: input.ownerUserId,
      role: "customer",
      templateKey: templates.customer,
    });
  if (input.targets.artist && templates.artist && input.artistId)
    recipients.push({
      userId: input.artistId,
      role: "artist",
      templateKey: templates.artist,
    });
  if (input.targets.finance && templates.finance)
    recipients.push({
      userId: null,
      role: "finance",
      templateKey: templates.finance,
    });
  if (input.targets.managers && templates.manager)
    recipients.push({
      userId: null,
      role: "manager",
      templateKey: templates.manager,
    });
  return recipients;
}

export function dispatchTemplateKey(input: {
  methodId: string | null;
  trackingNumber: string | null;
}) {
  if (input.methodId === "studio_handoff") return "commission.handoff";
  if (input.trackingNumber) return "commission.dispatched";
  return "commission.dispatched.untracked";
}
