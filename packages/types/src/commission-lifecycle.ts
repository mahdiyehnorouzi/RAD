/** Versioned commission contract. Not a replacement for server authorization. */
export const COMMISSION_PHASES = [
  "submitted", "review", "quote", "deposit", "making", "balance",
  "fulfillment", "delivered", "declined", "cancelled",
] as const;
export type CommissionPhase = (typeof COMMISSION_PHASES)[number];
export type CommissionActor = "customer" | "artist" | "manager" | "finance" | "system";
export type CommissionShipmentStatus = "not_ready" | "ready" | "dispatched" | "delivered";
export type CommissionPaymentStatus = "pending" | "processing" | "under_review" | "verified" | "rejected" | "failed" | "refunded";
export type CommissionLifecycle = {
  version: 1;
  phase: CommissionPhase;
  assignedArtistId: string | null;
  acceptedQuoteRevision: number | null;
  depositStatus: CommissionPaymentStatus;
  balanceStatus: CommissionPaymentStatus;
  shipmentStatus: CommissionShipmentStatus;
  blocked: boolean;
  revision: number;
};
export const COMMISSION_COMMANDS = [
  "assign", "accept_specification", "send_quote", "request_quote_revision",
  "accept_quote", "start_making", "publish_final", "mark_ready",
  "dispatch", "confirm_delivery",
] as const;
export type CommissionCommand = (typeof COMMISSION_COMMANDS)[number];
/** Display only; actual command guards use trusted persisted evidence in the API. */
export const COMMISSION_COMMAND_PHASES = {
  assign: ["submitted", "review"],
  accept_specification: ["review"],
  send_quote: ["review", "quote"],
  request_quote_revision: ["quote"],
  accept_quote: ["quote"],
  start_making: ["deposit"],
  publish_final: ["making"],
  mark_ready: ["balance"],
  dispatch: ["fulfillment"],
  confirm_delivery: ["fulfillment"],
} as const satisfies Record<CommissionCommand, readonly CommissionPhase[]>;
