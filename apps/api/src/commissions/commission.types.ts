import { randomUUID } from "node:crypto";
import type {
  CommissionLifecycle,
  CommissionQuoteVersion,
  CommissionSpecificationVersion,
} from "@rad/types";
import type { PolicyAcceptance } from "../policies/type";

export type LocaleCopy = { fa: string; en: string };

export type MakingStageId =
  | "design_submitted"
  | "feasibility"
  | "quote"
  | "approval_deposit"
  | "making"
  | "pre_kiln"
  | "firing"
  | "reveal"
  | "shipping"
  | "complete"
  | "declined";

export type NextActor = "customer" | "artist" | "none";

export type MakingBrief = {
  voice?: string;
  concept: string;
  dimensions: string;
  material: string;
  intendedUse: string;
  budget: string;
  permission: string;
  category: string;
  image?: string;
  images?: string[];
  colors?: string[];
  finish?: string;
  pattern?: string;
  forms?: string[];
  size?: string;
  timeline?: string;
};

export type StageMessage = {
  id: string;
  stageId: MakingStageId;
  author: "customer" | "artist" | "system";
  body: LocaleCopy;
  createdAt: number;
  internal?: boolean;
  attachments?: Array<{
    id: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    mediaKind: "image" | "audio" | "document";
    downloadPath: string;
  }>;
};

export type MakingCommission = {
  id: string;
  title: LocaleCopy;
  customerName: string;
  artistName: string;
  brief: MakingBrief;
  stage: MakingStageId;
  nextActor: NextActor;
  estimatedCompletion: number;
  deadlineAt?: number;
  tracking?: string;
  createdAt: number;
  updatedAt: number;
  kilnLocked: boolean;
  quote?: unknown;
  approvedSnapshot?: unknown;
  specifications?: CommissionSpecificationVersion[];
  quotes?: CommissionQuoteVersion[];
  /** Custom-order rule versions the customer accepted when sending the request. */
  policyAcceptance?: PolicyAcceptance;
  messages: StageMessage[];
  changeRequests: Array<{
    id: string;
    whatChanged: LocaleCopy;
    whyNecessary: LocaleCopy;
    priceImpact: LocaleCopy;
    timeImpact: LocaleCopy;
    alternative?: LocaleCopy;
    createdAt: number;
    status: "open" | "accepted" | "withdrawn";
  }>;
  updates: unknown[];
  preKiln?: unknown;
  firing?: unknown;
  payments: unknown[];
  audit: Array<{
    id: string;
    at: number;
    actor: "customer" | "artist" | "system";
    stageId: MakingStageId;
    action: LocaleCopy;
  }>;
  internalNotes: StageMessage[];
  lifecycle?: CommissionLifecycle;
};

export function loc(fa: string, en: string): LocaleCopy {
  return { fa, en };
}

export function newEntityId(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

export function newCommissionId() {
  return `RAD-M-1405-${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
}
