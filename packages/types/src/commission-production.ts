import type {
  CommissionPhase,
  CommissionShipmentStatus,
} from "./commission-lifecycle";

/** Milestone labels copied onto a commission when production starts. */
export type CommissionProductionStage = {
  id: string;
  label: { fa: string; en: string };
};

export const COMMISSION_PRODUCTION_SHIPPING_METHODS = [
  "agreed_post",
  "studio_handoff",
] as const;
export type CommissionProductionShippingMethod =
  (typeof COMMISSION_PRODUCTION_SHIPPING_METHODS)[number];

export type CommissionProductionCommand =
  | { type: "start_production" }
  | {
      type: "record_progress";
      stageId: string;
      description: string;
      attachmentIds: string[];
      visibility: "customer" | "internal";
      feedbackRequested?: boolean;
      blocking?: boolean;
      advance?: boolean;
    }
  | {
      type: "respond_feedback";
      progressEventId: string;
      decision: string;
    }
  | {
      type: "report_delay";
      reason: string;
      explanation: string;
      proposedCompletionAt: number;
      attachmentIds?: string[];
    }
  | {
      type: "propose_amendment";
      summary: string;
      specificationFields?: Record<string, unknown>;
      proposedTotalToman?: number;
      blocking?: boolean;
    }
  | {
      type: "decide_amendment";
      amendmentId: string;
      decision: "accept" | "reject";
    }
  | {
      type: "report_failure";
      reason: string;
      proposedResolution: string;
      attachmentIds?: string[];
      suspend?: boolean;
      remake?: boolean;
      revisedCompletionAt?: number;
    }
  | {
      type: "open_case";
      kind: "dispute" | "discrepancy" | "delivery_issue";
      reason: string;
      description: string;
      attachmentIds?: string[];
    }
  | {
      type: "manage_case";
      caseId: string;
      action: "request_info" | "resolve" | "pause" | "resume" | "remake";
      note: string;
    }
  | {
      type: "confirm_quality";
      notes: string;
      matchesSpecification: boolean;
      attachmentIds: string[];
    }
  | {
      type: "reveal_artwork";
      description: string;
      attachmentIds: string[];
      measurements?: string;
      care?: string;
      differences?: string;
    }
  | { type: "confirm_address"; addressId: string; instructions?: string }
  | {
      type: "complete_packaging";
      notes?: string;
      weightGrams?: number;
      dimensions?: string;
      attachmentIds?: string[];
    }
  | {
      type: "dispatch";
      methodId: CommissionProductionShippingMethod;
      carrierName?: string;
      trackingNumber?: string;
      trackingUrl?: string;
    }
  | {
      type: "confirm_delivery";
      mode: "customer" | "manager";
      note?: string;
      attachmentIds?: string[];
    }
  | {
      type: "report_damage";
      description: string;
      attachmentIds: string[];
    }
  | { type: "complete_commission" }
  | { type: "submit_feedback"; rating: number; comment: string };

export type CommissionProductionCommandRequest = {
  operationId: string;
  expectedRevision: number;
  command: CommissionProductionCommand;
};

export type CommissionProductionQueueBucket =
  | "awaiting_production_start"
  | "in_production"
  | "awaiting_customer_decision"
  | "delayed"
  | "paused"
  | "requires_manager"
  | "ready_for_reveal"
  | "awaiting_settlement"
  | "ready_for_packaging"
  | "ready_for_dispatch"
  | "dispatched"
  | "delivery_issue"
  | "completed"
  | "other";

/** Customer-safe projection. Private notes and other customers' addresses are omitted by the server. */
export type CommissionProductionView = {
  commissionId: string;
  revision: number;
  phase: CommissionPhase;
  shipmentStatus: CommissionShipmentStatus;
  operationalStatus: string;
  queueBucket: CommissionProductionQueueBucket;
  productionAllowed: boolean;
  shippingAllowed: boolean;
  fullySettled: boolean;
  outstandingToman: number | null;
  totalToman: number | null;
  verifiedPaymentsToman: number | null;
  stages: Array<
    CommissionProductionStage & {
      state: "completed" | "current" | "upcoming";
    }
  >;
  milestone: {
    completed: number;
    total: number;
    share: number;
    basis: "configured_milestones";
  };
  templateKey: string | null;
  estimatedCompletionAt: number | null;
  originalEstimatedCompletionAt: number | null;
  deliveryWindow: string | null;
  shippingTerms: string | null;
  shippingAmountToman: number | null;
  updates: Array<{
    id: string;
    stageId: string | null;
    description: string;
    visibility: "customer" | "internal";
    authorKey: string;
    createdAt: number;
    attachmentIds: string[];
    attachmentUrls: string[];
    feedbackRequested: boolean;
    blocking: boolean;
  }>;
  scheduleRevisions: Array<{
    id: string;
    previousCompletionAt: number | null;
    proposedCompletionAt: number;
    reason: string;
    explanation: string;
    createdAt: number;
  }>;
  amendments: Array<{
    id: string;
    status: "proposed" | "accepted" | "rejected" | "superseded";
    summary: string;
    specificationFields: Record<string, unknown> | null;
    originalTotalToman: number;
    proposedTotalToman: number | null;
    differenceToman: number | null;
    blocking: boolean;
    createdAt: number;
    decidedAt: number | null;
  }>;
  cases: Array<{
    id: string;
    kind: string;
    status: string;
    blocking: boolean;
    reason: string;
    description: string;
    resolution: string | null;
    createdAt: number;
  }>;
  reveals: Array<{
    id: string;
    version: number;
    description: string;
    attachmentIds: string[];
    attachmentUrls: string[];
    measurements: string | null;
    care: string | null;
    differences: string | null;
    createdAt: number;
  }>;
  qualityControl: {
    confirmed: boolean;
    notes: string | null;
    matchesSpecification: boolean | null;
  };
  address: {
    recipientName: string;
    phone: string;
    provinceLabel: string;
    cityLabel: string;
    address: string;
    postalCode: string | null;
    instructions: string | null;
    confirmedAt: number;
  } | null;
  packaging: {
    status: "none" | "completed";
    notes: string | null;
    weightGrams: number | null;
    dimensions: string | null;
    attachmentUrls: string[];
  };
  shipment: {
    dispatchedAt: number | null;
    methodId: CommissionProductionShippingMethod | null;
    carrierName: string | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
    reference: string | null;
  };
  delivery: {
    confirmedAt: number | null;
    mode: "customer" | "manager" | null;
    note: string | null;
  };
  feedback: { rating: number; comment: string } | null;
  actions: CommissionProductionCommand["type"][];
  outstandingCustomerActions: string[];
  blocking: boolean;
};
