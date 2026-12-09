import type {
  CommissionPhase,
  CommissionProductionQueueBucket,
  CommissionProductionShippingMethod,
  CommissionProductionStage,
  CommissionShipmentStatus,
} from "@rad/types";

export const DEFAULT_PRODUCTION_STAGES: CommissionProductionStage[] = [
  { id: "preparing", label: { fa: "آماده‌سازی", en: "Preparing" } },
  { id: "making", label: { fa: "ساخت", en: "Making" } },
  { id: "quality_control", label: { fa: "کنترل کیفیت", en: "Quality control" } },
  { id: "artwork_ready", label: { fa: "اثر آماده است", en: "Artwork ready" } },
];

export const CERAMIC_PRODUCTION_STAGES: CommissionProductionStage[] = [
  {
    id: "materials",
    label: { fa: "آماده‌سازی مواد", en: "Preparing materials" },
  },
  {
    id: "forming",
    label: { fa: "شکل‌دهی و ساخت", en: "Forming and sculpting" },
  },
  { id: "drying", label: { fa: "خشک شدن", en: "Drying" } },
  { id: "first_firing", label: { fa: "پخت اول", en: "First firing" } },
  {
    id: "glazing",
    label: { fa: "نقاشی یا لعاب", en: "Painting or glazing" },
  },
  { id: "final_firing", label: { fa: "پخت نهایی", en: "Final firing" } },
  {
    id: "quality_control",
    label: { fa: "کنترل کیفیت", en: "Quality control" },
  },
  {
    id: "artwork_ready",
    label: { fa: "اثر آماده است", en: "Artwork ready" },
  },
];

export const SHIPPING_METHOD_RULES: Record<
  CommissionProductionShippingMethod,
  { trackingRequired: boolean }
> = {
  agreed_post: { trackingRequired: true },
  studio_handoff: { trackingRequired: false },
};

export function chooseProductionTemplate(
  templates: Array<{
    key: string;
    categoryId: string | null;
    stages: CommissionProductionStage[];
    active: boolean;
  }>,
  category: { id: string; slug: string; name: string } | null,
): { key: string; stages: CommissionProductionStage[] } {
  const active = templates.filter(
    (template) => template.active && template.stages.length > 0,
  );
  const specific = category
    ? active.find((template) => template.categoryId === category.id)
    : undefined;
  if (specific) return { key: specific.key, stages: specific.stages };
  const ceramic = /ceramic|سرامیک/i.test(
    `${category?.slug ?? ""} ${category?.name ?? ""}`,
  );
  const key = ceramic ? "ceramic" : "default";
  const named = active.find((template) => template.key === key);
  if (named) return { key: named.key, stages: named.stages };
  return {
    key,
    stages: ceramic ? CERAMIC_PRODUCTION_STAGES : DEFAULT_PRODUCTION_STAGES,
  };
}

export function milestoneShare(completed: number, total: number) {
  const safeCompleted = Math.max(0, Math.min(completed, total));
  return {
    completed: safeCompleted,
    total,
    share: total === 0 ? 0 : Math.round((safeCompleted / total) * 100),
    basis: "configured_milestones" as const,
  };
}

export function normalizeShipmentTracking(value: string): string | null {
  const compact = value.replace(/[\s-]/g, "");
  if (!/^[A-Za-z0-9]{4,32}$/.test(compact)) return null;
  return compact;
}

export function supportedTrackingUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function productionQueueBucket(input: {
  phase: CommissionPhase;
  shipmentStatus: CommissionShipmentStatus;
  productionStatus:
    | "not_started"
    | "in_progress"
    | "paused"
    | "qc_passed"
    | "revealed"
    | null;
  productionAllowed: boolean;
  fullySettled: boolean;
  addressConfirmed: boolean;
  packagingCompleted: boolean;
  deliveryConfirmed: boolean;
  delayed: boolean;
  customerDecision: boolean;
  blockingKinds: string[];
}): CommissionProductionQueueBucket {
  if (input.phase === "delivered") return "completed";
  if (
    input.blockingKinds.some((kind) =>
      ["damage", "delivery_issue"].includes(kind),
    )
  )
    return "delivery_issue";
  if (
    input.blockingKinds.some((kind) =>
      ["dispute", "discrepancy", "failure", "remake"].includes(kind),
    )
  )
    return "requires_manager";
  if (input.shipmentStatus === "dispatched" && !input.deliveryConfirmed)
    return "dispatched";
  if (input.packagingCompleted && input.shipmentStatus !== "dispatched")
    return "ready_for_dispatch";
  if (
    input.phase === "balance" &&
    input.fullySettled &&
    input.addressConfirmed &&
    input.productionStatus === "revealed"
  )
    return "ready_for_packaging";
  if (input.phase === "balance" && !input.fullySettled) return "awaiting_settlement";
  if (input.productionStatus === "qc_passed") return "ready_for_reveal";
  if (input.customerDecision) return "awaiting_customer_decision";
  if (input.productionStatus === "paused") return "paused";
  if (input.delayed && input.phase === "making") return "delayed";
  if (input.phase === "making") return "in_production";
  if (input.phase === "deposit" && input.productionAllowed)
    return "awaiting_production_start";
  return "other";
}
