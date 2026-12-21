import type {
  CommissionLifecycle,
  CommissionPaymentStatus,
  CommissionPhase,
  CommissionShipmentStatus,
} from "./commission-lifecycle";

/**
 * Customer-facing milestones. This is a presentation map over the persisted
 * lifecycle. It does not replace the backend phase machine.
 */
export const CUSTOMER_MILESTONES = [
  { id: "request", fa: "ثبت سفارش", en: "Request received" },
  { id: "conversation", fa: "بررسی و گفتگو", en: "Review and conversation" },
  { id: "agreement", fa: "توافق نهایی", en: "Final agreement" },
  { id: "deposit", fa: "پیش‌پرداخت", en: "Deposit" },
  { id: "production", fa: "ساخت اثر", en: "Making" },
  { id: "reveal", fa: "رونمایی و تسویه", en: "Reveal and settlement" },
  { id: "shipment", fa: "آماده‌سازی و ارسال", en: "Packing and shipment" },
  { id: "delivery", fa: "تحویل اثر", en: "Delivery" },
] as const;

export type CustomerMilestoneId = (typeof CUSTOMER_MILESTONES)[number]["id"];

export type CustomerAction =
  | "conversation"
  | "review_specification"
  | "review_quote"
  | "pay_deposit"
  | "pay_balance"
  | "confirm_address"
  | "confirm_delivery"
  | "view_artwork";

export type CustomerNotice =
  | "waiting_assignment"
  | "waiting_artist"
  | "waiting_customer"
  | "waiting_receipt_review"
  | "waiting_verified_payment"
  | "production_active"
  | "production_paused"
  | "production_delayed"
  | "artwork_ready"
  | "awaiting_settlement"
  | "packaging"
  | "ready_to_dispatch"
  | "dispatched"
  | "delivered"
  | "completed"
  | "dispute"
  | "refund_pending"
  | "refund_completed"
  | "reconciliation"
  | "declined"
  | "cancelled";

export type CustomerPresentation = {
  /** 1–8. Exceptions never move this backwards. */
  index: number;
  id: CustomerMilestoneId;
  label: { fa: string; en: string };
  heading: { fa: string; en: string };
  description: { fa: string; en: string };
  /** Milestones strictly before the current one. */
  completed: CustomerMilestoneId[];
  current: CustomerMilestoneId;
  upcoming: CustomerMilestoneId[];
  responsible: "customer" | "artist" | "rad" | "finance" | "none";
  primaryAction: CustomerAction | null;
  notices: CustomerNotice[];
  depositVerified: boolean;
  balanceVerified: boolean;
  /** An uploaded receipt is not a verified payment. */
  receiptPending: boolean;
};

export type CustomerPresentationInput = {
  lifecycle?: Pick<
    CommissionLifecycle,
    | "phase"
    | "assignedArtistId"
    | "depositStatus"
    | "balanceStatus"
    | "shipmentStatus"
    | "blocked"
    | "reconciliation"
  > | null;
  /**
   * Biography stage stored on the legacy payload. Used only when no
   * lifecycle exists (sample records). Ignored once a lifecycle is present,
   * because that field stops updating after the deposit is accepted.
   */
  legacyStage?: string | null;
  pendingSpecification?: boolean;
  pendingQuote?: boolean;
  production?: "active" | "paused" | "delayed" | null;
  dispute?: boolean;
  refund?: "pending" | "completed" | null;
};

const LEGACY_INDEX: Record<string, number> = {
  design_submitted: 1,
  feasibility: 2,
  quote: 3,
  approval_deposit: 4,
  making: 5,
  pre_kiln: 5,
  firing: 5,
  reveal: 6,
  shipping: 7,
  complete: 8,
  declined: 1,
};

function milestoneAt(index: number) {
  return CUSTOMER_MILESTONES[index - 1] ?? CUSTOMER_MILESTONES[0];
}

function phaseIndex(
  phase: CommissionPhase,
  shipment: CommissionShipmentStatus,
): number {
  switch (phase) {
    case "submitted":
      return 1;
    case "review":
      return 2;
    case "quote":
      return 3;
    case "deposit":
      return 4;
    case "making":
      return 5;
    case "balance":
      return 6;
    case "fulfillment":
      return shipment === "delivered" ? 8 : 7;
    case "delivered":
      return 8;
    case "declined":
    case "cancelled":
      return 1;
    default:
      return 1;
  }
}

function verified(status: CommissionPaymentStatus) {
  return status === "verified";
}

function receiptPending(status: CommissionPaymentStatus) {
  return status === "under_review" || status === "processing";
}

function payable(status: CommissionPaymentStatus) {
  return status === "pending" || status === "rejected" || status === "failed";
}

export function customerMoney(input: {
  totalToman: number | null;
  depositToman: number | null;
  depositStatus: CommissionPaymentStatus;
  balanceStatus: CommissionPaymentStatus;
}) {
  const depositPaid = verified(input.depositStatus)
    ? Math.max(0, input.depositToman ?? 0)
    : 0;
  const balanceDue =
    input.totalToman != null && input.depositToman != null
      ? Math.max(0, input.totalToman - input.depositToman)
      : 0;
  const balancePaid = verified(input.balanceStatus) ? balanceDue : 0;
  const verifiedToman = depositPaid + balancePaid;
  return {
    verifiedToman,
    outstandingToman:
      input.totalToman == null
        ? null
        : Math.max(0, input.totalToman - verifiedToman),
    depositVerified: verified(input.depositStatus),
    balanceVerified: verified(input.balanceStatus),
    receiptPending:
      receiptPending(input.depositStatus) ||
      receiptPending(input.balanceStatus),
  };
}

export function presentCustomerCommission(
  input: CustomerPresentationInput,
): CustomerPresentation {
  const lifecycle = input.lifecycle;
  const index = lifecycle
    ? phaseIndex(lifecycle.phase, lifecycle.shipmentStatus)
    : (LEGACY_INDEX[input.legacyStage ?? ""] ?? 1);
  const milestone = milestoneAt(index);
  const completed = CUSTOMER_MILESTONES.slice(0, index - 1).map(
    (item) => item.id,
  );
  const upcoming = CUSTOMER_MILESTONES.slice(index).map((item) => item.id);
  const notices: CustomerNotice[] = [];
  const phase = lifecycle?.phase;

  if (!lifecycle && input.legacyStage === "declined") notices.push("declined");
  if (phase === "declined") notices.push("declined");
  if (phase === "cancelled") notices.push("cancelled");
  if (phase === "submitted" && !lifecycle?.assignedArtistId)
    notices.push("waiting_assignment");
  if (input.production === "delayed") notices.push("production_delayed");
  if (input.production === "paused") notices.push("production_paused");
  if (input.production === "active") notices.push("production_active");
  if (input.dispute) notices.push("dispute");
  if (input.refund === "pending") notices.push("refund_pending");
  if (input.refund === "completed") notices.push("refund_completed");
  if (lifecycle && (lifecycle.blocked || lifecycle.reconciliation.length > 0)) {
    notices.push("reconciliation");
  }

  const depositVerified = lifecycle ? verified(lifecycle.depositStatus) : false;
  const balanceVerified = lifecycle ? verified(lifecycle.balanceStatus) : false;
  const pendingReceipt = lifecycle
    ? receiptPending(lifecycle.depositStatus) ||
      receiptPending(lifecycle.balanceStatus)
    : false;
  if (pendingReceipt) notices.push("waiting_receipt_review");

  let primaryAction: CustomerAction | null = null;
  let responsible: CustomerPresentation["responsible"] = "rad";
  let heading = {
    fa: "ایده‌ت به دستمون رسید!",
    en: "Your idea has reached us.",
  };
  let description = {
    fa: "درخواستت ثبت شده و در حال بررسی است.",
    en: "Your request is registered and being reviewed.",
  };

  if (index === 2) {
    heading = {
      fa: "از ایده تا یه اثر واقعی",
      en: "From an idea to a real work",
    };
    description = input.pendingSpecification
      ? {
          fa: "مشخصات پیشنهادی آماده است و منتظر بررسی توست.",
          en: "A specification is waiting for your review.",
        }
      : lifecycle?.assignedArtistId
        ? {
            fa: "گفتگو با هنرمندت باز است.",
            en: "The conversation with your artist is open.",
          }
        : {
            fa: "هنرمند مناسب سفارشت انتخاب می‌شود.",
            en: "An artist is being chosen for your order.",
          };
    if (input.pendingSpecification) {
      primaryAction = "review_specification";
      responsible = "customer";
      notices.push("waiting_customer");
    } else if (lifecycle?.assignedArtistId) {
      responsible = "artist";
      notices.push("waiting_artist");
    }
  } else if (index === 3) {
    heading = {
      fa: "پیشنهاد ساخت اثرت آماده‌ست",
      en: "The proposal for your work is ready",
    };
    description = input.pendingQuote
      ? {
          fa: "آخرین پیشنهاد معتبر را می‌توانی بپذیری یا برای اصلاح برگردانی.",
          en: "You can accept the latest proposal or send it back.",
        }
      : {
          fa: "پیشنهاد ساخت در حال آماده‌شدن است.",
          en: "The proposal is being prepared.",
        };
    if (input.pendingQuote) {
      primaryAction = "review_quote";
      responsible = "customer";
      notices.push("waiting_customer");
    } else {
      responsible = "artist";
      notices.push("waiting_artist");
    }
  } else if (index === 4) {
    heading = {
      fa: "یه قدم مونده تا شروع ساخت",
      en: "One step remains before making begins",
    };
    if (pendingReceipt && lifecycle?.phase === "deposit") {
      description = {
        fa: "رسیدت در حال بررسی است. پرداخت دوباره لازم نیست.",
        en: "Your receipt is being reviewed. Do not pay again.",
      };
      responsible = "finance";
    } else if (lifecycle && payable(lifecycle.depositStatus)) {
      description = {
        fa: "پیش‌پرداخت توافق‌شده را از بخش توافق و پرداخت انجام بده.",
        en: "Pay the agreed deposit from Agreement and payment.",
      };
      primaryAction = "pay_deposit";
      responsible = "customer";
      notices.push("waiting_verified_payment");
    } else if (depositVerified) {
      description = {
        fa: "پیش‌پرداخت تأیید شده است.",
        en: "The deposit is verified.",
      };
      responsible = "rad";
    }
  } else if (index === 5) {
    heading = { fa: "اثرت داره شکل می‌گیره", en: "Your work is taking shape" };
    description =
      input.production === "delayed"
        ? {
            fa: "ساخت ادامه دارد و زمان‌بندی تأییدشده تغییر کرده است.",
            en: "Making continues, with an approved schedule change.",
          }
        : input.production === "paused"
          ? {
              fa: "ساخت موقتاً متوقف شده است.",
              en: "Making is paused.",
            }
          : {
              fa: "تازه‌ترین خبر ساخت را در مسیر اثر می‌بینی.",
              en: "The latest making update is on the journey.",
            };
    responsible = "artist";
  } else if (index === 6) {
    heading = { fa: "بالاخره وقت دیدنشه!", en: "It is time to see it" };
    description = {
      fa: "تصویر اثر نهایی و مانده‌ی حساب در مسیر اثر و توافق و پرداخت است.",
      en: "The final photographs and the balance are ready to review.",
    };
    notices.push("artwork_ready");
    if (lifecycle && payable(lifecycle.balanceStatus) && !pendingReceipt) {
      primaryAction = "pay_balance";
      responsible = "customer";
      notices.push("awaiting_settlement");
    } else if (pendingReceipt && lifecycle?.phase === "balance") {
      responsible = "finance";
    } else {
      primaryAction = "view_artwork";
      responsible = "customer";
    }
  } else if (index === 7) {
    const shipment = lifecycle?.shipmentStatus ?? "not_ready";
    if (shipment === "dispatched") {
      heading = { fa: "اثر ارسال شد", en: "Your work has been dispatched" };
      description = {
        fa: "رهگیری را فقط اگر ثبت شده باشد می‌بینی.",
        en: "Tracking appears only after it is recorded.",
      };
      notices.push("dispatched");
      responsible = "rad";
    } else if (shipment === "ready") {
      heading = { fa: "آماده ارسال", en: "Ready to dispatch" };
      description = {
        fa: "اثر بسته‌بندی شده و هنوز ارسال نشده است.",
        en: "The work is packed and has not been dispatched.",
      };
      notices.push("ready_to_dispatch");
      responsible = "rad";
    } else {
      heading = { fa: "در حال آماده‌سازی ارسال", en: "Preparing to ship" };
      description = {
        fa: "نشانی تحویل را تأیید کن تا بسته‌بندی ادامه پیدا کند.",
        en: "Confirm the delivery address so packing can continue.",
      };
      notices.push("packaging");
      primaryAction = "confirm_address";
      responsible = "customer";
    }
  } else if (index === 8) {
    if (
      phase === "delivered" ||
      (!lifecycle && input.legacyStage === "complete")
    ) {
      heading = {
        fa: "این داستانِ رَد تو بود.",
        en: "This was your RAD story.",
      };
      description = {
        fa: "تحویل اثر ثبت شده است.",
        en: "Delivery is recorded.",
      };
      notices.push("completed");
      responsible = "none";
    } else {
      heading = { fa: "اثر به دستت رسیده؟", en: "Has your work arrived?" };
      description = {
        fa: "دریافت را تأیید کن، یا اگر مشکلی هست همان‌جا گزارش بده.",
        en: "Confirm receipt, or report a problem from the journey.",
      };
      notices.push("delivered");
      primaryAction = "confirm_delivery";
      responsible = "customer";
    }
  } else if (
    phase === "declined" ||
    (!lifecycle && input.legacyStage === "declined")
  ) {
    heading = {
      fa: "این درخواست ادامه پیدا نکرد",
      en: "This request did not continue",
    };
    description = {
      fa: "وضعیت را در خلاصه می‌بینی.",
      en: "The summary explains where it stopped.",
    };
    responsible = "rad";
  }

  if (phase === "cancelled") {
    heading = { fa: "سفارش لغو شده است", en: "This order was cancelled" };
    description = {
      fa: "جزئیات و سوابق سفارش همچنان در دسترس است.",
      en: "Order details and history remain available.",
    };
    primaryAction = null;
    responsible = "none";
  }

  if (lifecycle && (lifecycle.blocked || lifecycle.reconciliation.length > 0)) {
    if (
      primaryAction === "pay_deposit" ||
      primaryAction === "pay_balance" ||
      primaryAction === "confirm_address" ||
      primaryAction === "confirm_delivery"
    ) {
      primaryAction = null;
      responsible = "finance";
    }
    description = {
      fa: "وضعیت سفارش نیازمند بررسی است. تا پایان بررسی دوباره پرداخت نکن.",
      en: "The order requires review. Do not pay again until review is complete.",
    };
  }

  if (input.dispute && index >= 5) {
    if (
      primaryAction === "pay_balance" ||
      primaryAction === "confirm_address" ||
      primaryAction === "confirm_delivery"
    ) {
      primaryAction = null;
      responsible = "rad";
    }
    description = {
      fa: "یک مورد باز روی همین مرحله ثبت شده و مسیر طی‌شده پاک نمی‌شود.",
      en: "An open case sits on this stage. Completed progress stays.",
    };
  }

  return {
    index,
    id: milestone.id,
    label: { fa: milestone.fa, en: milestone.en },
    heading,
    description,
    completed,
    current: milestone.id,
    upcoming,
    responsible,
    primaryAction,
    notices,
    depositVerified,
    balanceVerified,
    receiptPending: pendingReceipt,
  };
}
