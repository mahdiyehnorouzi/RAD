/** Versioned commission contract shared by the API, Admin, and Storefront. */
export const COMMISSION_PHASES = [
  "submitted",
  "review",
  "quote",
  "deposit",
  "making",
  "balance",
  "fulfillment",
  "delivered",
  "declined",
  "cancelled",
] as const;
export type CommissionPhase = (typeof COMMISSION_PHASES)[number];

export const COMMISSION_CUSTOMER_MILESTONES = [
  "submitted",
  "review",
  "quote",
  "deposit",
  "making",
  "balance",
  "fulfillment",
  "delivered",
] as const satisfies readonly CommissionPhase[];

export type CommissionActor =
  "customer" | "artist" | "manager" | "finance" | "system";
export type CommissionShipmentStatus =
  "not_ready" | "ready" | "dispatched" | "delivered";
export type CommissionPaymentStatus =
  | "pending"
  | "processing"
  | "under_review"
  | "verified"
  | "rejected"
  | "failed"
  | "refunded";
export type CommissionPaymentKind = "deposit" | "balance";
export type CommissionPaymentMethod = "zarinpal" | "card_to_card";
export type CommissionPaymentAttemptStatus =
  | "created"
  | "awaiting_gateway"
  | "verification_pending"
  | "under_review"
  | "verified"
  | "failed"
  | "canceled"
  | "expired"
  | "rejected"
  | "requires_reconciliation";
export type CommissionPaymentEvidenceStatus =
  "pending_review" | "verified" | "rejected";

export type CommissionPaymentEvidenceSummary = {
  id: string;
  commissionId: string;
  kind: CommissionPaymentKind;
  amountToman: number;
  quoteRevision: number;
  status: CommissionPaymentEvidenceStatus;
  submittedAt: number;
};

/** Server-computed projection. Amounts use integer toman at the customer/API boundary. */
export type CommissionFinancialSummary = {
  currency: "TOMAN";
  totalToman: number;
  requiredDepositToman: number;
  verifiedDepositToman: number;
  verifiedBalanceToman: number;
  refundedToman: number;
  outstandingToman: number;
  depositSettled: boolean;
  fullySettled: boolean;
  productionAllowed: boolean;
  shippingAllowed: boolean;
  requiresReconciliation: boolean;
};

/** Immutable version submitted for customer review. `fields` is domain-flexible,
 * but revision, author and decision history are always server-owned. */
export type CommissionSpecificationVersion = {
  revision: number;
  fields: Record<string, unknown>;
  status: "submitted" | "changes_requested" | "accepted";
  authorId: string;
  submittedAt: number;
  decisions: Array<{
    actorId: string;
    decision: "accepted" | "changes_requested";
    reason?: string;
    at: number;
  }>;
};

export type CommissionQuoteVersion = {
  revision: number;
  specificationRevision: number;
  artworkAmount: number;
  depositAmount: number;
  balanceAmount: number;
  shippingAmount: number | null;
  shippingTerms: string | null;
  totalAmount: number;
  currency: "IRR";
  unit: "rial";
  productionDays: number;
  deliveryWindow: string;
  validUntil: number;
  explanation?: string;
  status:
    "pending" | "changes_requested" | "accepted" | "superseded" | "expired";
  authorId: string;
  submittedAt: number;
  decisions: Array<{
    actorId: string;
    decision: "accepted" | "changes_requested";
    reason?: string;
    at: number;
  }>;
};

export type CommissionNegotiationCommand =
  | { type: "submit_specification"; fields: Record<string, unknown> }
  | {
      type: "decide_specification";
      revision: number;
      decision: "accept" | "request_changes";
      reason?: string;
    }
  | {
      type: "submit_quote";
      specificationRevision: number;
      artworkAmount: number;
      depositAmount: number;
      shippingAmount: number | null;
      shippingTerms: string | null;
      productionDays: number;
      deliveryWindow: string;
      validUntil: number;
      explanation?: string;
      specificationFields?: Record<string, unknown>;
    }
  | {
      type: "decide_quote";
      revision: number;
      decision: "accept" | "request_changes";
      reason?: string;
    };

/** Persisted in the additive Commission.lifecycle column. */
export type CommissionLifecycle = {
  version: 1;
  phase: CommissionPhase;
  assignedArtistId: string | null;
  specificationRevision: number;
  acceptedSpecificationRevision: number | null;
  quoteRevision: number;
  acceptedQuoteRevision: number | null;
  depositStatus: CommissionPaymentStatus;
  balanceStatus: CommissionPaymentStatus;
  shipmentStatus: CommissionShipmentStatus;
  blocked: boolean;
  reconciliation: string[];
  revision: number;
  /**
   * `required` commissions are registered under the production contract and
   * cannot settle or ship without a revealed production record. Rows written
   * before that contract, and fixtures explicitly marked `legacy`, keep the
   * Phase 4 settlement path. Absence of a production row is not eligibility.
   */
  productionContract?: "legacy" | "required";
};

export const COMMISSION_COMMANDS = [
  "assign",
  "start_review",
  "decide",
  "cancel",
] as const;
export type CommissionCommandType = (typeof COMMISSION_COMMANDS)[number];

/** Intent-only command input. Server derives actor, phase, payment, and ownership. */
export type CommissionCommandInput =
  | {
      type: "assign";
      artistId: string | null;
      reason: { fa: string; en: string };
    }
  | { type: "start_review" }
  | {
      type: "decide";
      decision: "approve" | "request_change" | "offer_alternative" | "decline";
      reason?: { fa: string; en: string };
      alternative?: { fa: string; en: string };
      change?: {
        whatChanged: { fa: string; en: string };
        whyNecessary: { fa: string; en: string };
        priceImpact: { fa: string; en: string };
        timeImpact: { fa: string; en: string };
      };
    }
  | { type: "cancel"; reason?: { fa: string; en: string } };

export type CommissionCommandRequest = {
  operationId: string;
  expectedRevision: number;
  command: CommissionCommandInput;
};

export type CommissionCommandResult = {
  lifecycle: CommissionLifecycle;
  revision: number;
};
