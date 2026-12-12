import type { CommissionLifecycle } from "@rad/types";

export const DEFAULT_QUOTE_VALID_HOURS = 72;

export type SlaConfig = {
  responseMs: number;
  cooldownMs: number;
  escalationMs: number;
};

export type SlaAction = {
  action: string;
  recipientRole: "customer" | "artist" | "manager" | "finance";
  recipientUserId: string | null;
  templateKey: string;
  deadlineAt: number;
  escalate: boolean;
};

export function dueSlaActions(input: {
  now: number;
  lifecycle: CommissionLifecycle;
  createdAt: number;
  ownerUserId: string | null;
  quoteValidUntil: number | null;
  quoteStatus: string | null;
  productionStarted: boolean;
  completionAt: number | null;
  blockingDispute: boolean;
  paused: boolean;
  config: SlaConfig;
}): SlaAction[] {
  const { lifecycle, now, config } = input;
  if (["delivered", "declined", "cancelled"].includes(lifecycle.phase))
    return [];
  if (input.blockingDispute || input.paused) return [];
  const actions: SlaAction[] = [];
  const overdue = (deadline: number) => now >= deadline;
  const push = (
    action: Omit<SlaAction, "escalate"> & { escalate?: boolean },
  ) => {
    actions.push({ ...action, escalate: Boolean(action.escalate) });
  };

  if (!lifecycle.assignedArtistId && lifecycle.phase === "submitted") {
    const deadline = input.createdAt + config.responseMs;
    if (overdue(deadline))
      push({
        action: "unassigned",
        recipientRole: "manager",
        recipientUserId: null,
        templateKey: "commission.sla.escalation",
        deadlineAt: deadline,
        escalate: true,
      });
  }

  if (
    lifecycle.assignedArtistId &&
    (lifecycle.phase === "submitted" || lifecycle.phase === "review")
  ) {
    const deadline = input.createdAt + config.responseMs;
    if (overdue(deadline)) {
      push({
        action: "artist_response",
        recipientRole: "artist",
        recipientUserId: lifecycle.assignedArtistId,
        templateKey: "commission.sla.reminder",
        deadlineAt: deadline,
      });
      if (now >= deadline + config.escalationMs)
        push({
          action: "artist_response",
          recipientRole: "manager",
          recipientUserId: null,
          templateKey: "commission.sla.escalation",
          deadlineAt: deadline,
          escalate: true,
        });
    }
  }

  if (lifecycle.phase === "quote" && input.quoteStatus === "pending") {
    if (input.quoteValidUntil && now >= input.quoteValidUntil) {
      push({
        action: "quote_expired",
        recipientRole: "customer",
        recipientUserId: input.ownerUserId,
        templateKey: "commission.quote.expired",
        deadlineAt: input.quoteValidUntil,
      });
    } else if (
      input.quoteValidUntil &&
      now >= input.quoteValidUntil - config.responseMs
    ) {
      push({
        action: "quote_pending",
        recipientRole: "customer",
        recipientUserId: input.ownerUserId,
        templateKey: "commission.sla.reminder",
        deadlineAt: input.quoteValidUntil,
      });
    }
  }

  if (lifecycle.phase === "deposit" && lifecycle.depositStatus !== "verified") {
    const deadline = input.createdAt + config.responseMs;
    if (overdue(deadline) && input.ownerUserId)
      push({
        action: "deposit_pending",
        recipientRole: "customer",
        recipientUserId: input.ownerUserId,
        templateKey: "commission.sla.reminder",
        deadlineAt: deadline,
      });
  }

  if (
    lifecycle.depositStatus === "verified" &&
    lifecycle.phase === "deposit" &&
    !input.productionStarted &&
    lifecycle.assignedArtistId
  ) {
    const deadline = input.createdAt + config.responseMs;
    if (overdue(deadline))
      push({
        action: "production_not_started",
        recipientRole: "artist",
        recipientUserId: lifecycle.assignedArtistId,
        templateKey: "commission.sla.reminder",
        deadlineAt: deadline,
      });
  }

  if (
    input.completionAt &&
    now >= input.completionAt &&
    lifecycle.phase === "making" &&
    lifecycle.assignedArtistId
  ) {
    push({
      action: "production_overdue",
      recipientRole: "artist",
      recipientUserId: lifecycle.assignedArtistId,
      templateKey: "commission.sla.reminder",
      deadlineAt: input.completionAt,
    });
    push({
      action: "production_overdue",
      recipientRole: "manager",
      recipientUserId: null,
      templateKey: "commission.sla.escalation",
      deadlineAt: input.completionAt,
      escalate: true,
    });
  }

  if (
    lifecycle.phase === "balance" &&
    lifecycle.balanceStatus !== "verified" &&
    input.ownerUserId
  ) {
    const deadline = input.createdAt + config.responseMs;
    if (overdue(deadline))
      push({
        action: "settlement_outstanding",
        recipientRole: "customer",
        recipientUserId: input.ownerUserId,
        templateKey: "commission.sla.reminder",
        deadlineAt: deadline,
      });
  }

  if (lifecycle.shipmentStatus === "ready" && lifecycle.assignedArtistId) {
    const deadline = input.createdAt + config.responseMs;
    if (overdue(deadline))
      push({
        action: "awaiting_dispatch",
        recipientRole: "artist",
        recipientUserId: lifecycle.assignedArtistId,
        templateKey: "commission.sla.reminder",
        deadlineAt: deadline,
      });
  }

  if (lifecycle.shipmentStatus === "dispatched" && input.ownerUserId) {
    const deadline = input.createdAt + config.responseMs;
    if (overdue(deadline))
      push({
        action: "delivery_confirmation",
        recipientRole: "customer",
        recipientUserId: input.ownerUserId,
        templateKey: "commission.delivery.reminder",
        deadlineAt: deadline,
      });
  }

  return actions;
}
