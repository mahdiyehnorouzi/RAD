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
