import type { CommissionLifecycle } from "@rad/types";

export type CommissionDetailTabId =
  | "summary"
  | "files"
  | "messages"
  | "history"
  | "decision"
  | "assignment"
  | "payments"
  | "agreement"
  | "production"
  | "notifications";

export type CommissionDetailTab = {
  id: CommissionDetailTabId;
  label: string;
};

const BASE_TABS: CommissionDetailTab[] = [
  { id: "summary", label: "خلاصه" },
  { id: "files", label: "فایل‌ها" },
  { id: "messages", label: "پیام‌ها" },
  { id: "history", label: "تاریخچه مراحل" },
  { id: "production", label: "تولید و ارسال" },
];

const DECISION_TAB: CommissionDetailTab = {
  id: "decision",
  label: "تصمیم",
};
const ASSIGNMENT_TAB: CommissionDetailTab = {
  id: "assignment",
  label: "مسئول سفارش",
};
const PAYMENTS_TAB: CommissionDetailTab = {
  id: "payments",
  label: "بررسی رسید",
};
const AGREEMENT_TAB: CommissionDetailTab = {
  id: "agreement",
  label: "مشخصات و پیشنهاد",
};

/** Same gate the decision pane already uses — do not widen permissions here. */
export function commissionDecisionTabVisible(input: {
  stage: string;
  nextActor: string;
  lifecycle?: CommissionLifecycle;
}) {
  if (input.lifecycle && input.lifecycle.phase !== "review") return false;
  return (
    input.stage === "design_submitted" ||
    (input.stage === "feasibility" && input.nextActor === "artist")
  );
}

export function commissionDetailTabs(input: {
  stage: string;
  nextActor: string;
  lifecycle?: CommissionLifecycle;
  canAssign?: boolean;
  canReviewFinance?: boolean;
  canRefundFinance?: boolean;
  canReconcileFinance?: boolean;
  canWrite?: boolean;
  canReadNotifications?: boolean;
}): CommissionDetailTab[] {
  const tabs = [...BASE_TABS];
  if (commissionDecisionTabVisible(input)) {
    tabs.push(DECISION_TAB);
  }
  if (input.canAssign) tabs.push(ASSIGNMENT_TAB);
  if (
    input.canReviewFinance ||
    input.canRefundFinance ||
    input.canReconcileFinance
  )
    tabs.push(PAYMENTS_TAB);
  if (input.canWrite) tabs.push(AGREEMENT_TAB);
  if (input.canReadNotifications)
    tabs.push({ id: "notifications", label: "اعلان‌ها" });
  return tabs;
}

export function defaultCommissionDetailTab(input: {
  stage: string;
  nextActor: string;
}): CommissionDetailTabId {
  return commissionDecisionTabVisible(input) ? "decision" : "summary";
}

type ActionInput = {
  stage: string;
  nextActor: string;
  lifecycle?: CommissionLifecycle;
  specificationStatus?: string;
  quoteStatus?: string;
  canWrite?: boolean;
  canAssign?: boolean;
  canReviewFinance?: boolean;
};

type NextAction = {
  owner: string;
  title: string;
  description: string;
  tab?: CommissionDetailTabId;
};

/** Guidance only: backend lifecycle, authorization and command gates remain authoritative. */
export function commissionNextAction(input: ActionInput): NextAction {
  const life = input.lifecycle;
  const artist = (
    title: string,
    description: string,
    tab: CommissionDetailTabId,
  ): NextAction => ({
    owner: "هنرمند / کارگاه",
    title,
    description,
    tab: input.canWrite ? tab : undefined,
  });
  const wait = (title: string, description: string): NextAction => ({
    owner: "مشتری",
    title,
    description,
  });
  const finance = (title: string, description: string): NextAction => ({
    owner: "تیم مالی",
    title,
    description,
    tab: input.canReviewFinance ? "payments" : undefined,
  });
  if (!life) {
    if (input.stage === "declined" || input.stage === "complete")
      return {
        owner: "—",
        title: "سفارش بسته شده",
        description: "اقدام دیگری لازم نیست.",
      };
    if (commissionDecisionTabVisible(input))
      return artist(
        "بررسی طرح",
        "در تب تصمیم، امکان ساخت طرح را بررسی کنید.",
        "decision",
      );
    return {
      owner: input.nextActor === "customer" ? "مشتری" : "کارگاه",
      title: "پیگیری سفارش",
      description: "وضعیت و تاریخچه سفارش را بررسی کنید.",
    };
  }
  if (
    life.phase === "declined" ||
    life.phase === "cancelled" ||
    life.phase === "delivered"
  )
    return {
      owner: "—",
      title: "مسیر سفارش پایان یافته",
      description: "اطلاعات و تاریخچه سفارش همچنان در دسترس است.",
    };
  if (life.blocked || life.reconciliation.length)
    return {
      owner: "تیم رَد / مالی",
      title: "نیاز به بررسی",
      description:
        "سفارش محدودیت عملیاتی یا مغایرت دارد؛ پیش از ادامه با مسئول مربوطه هماهنگ کنید.",
    };
  if (
    life.phase === "submitted" ||
    (life.phase === "review" && !life.assignedArtistId)
  )
    return {
      owner: "مدیر سفارش",
      title: "تعیین مسئول و شروع بررسی",
      description:
        "ابتدا هنرمند مسئول را مشخص کنید؛ سپس بررسی درخواست و گفتگو را شروع کنید.",
      tab: input.canAssign ? "assignment" : undefined,
    };
  if (life.phase === "review") {
    if (input.specificationStatus === "submitted")
      return wait(
        "منتظر تأیید مشخصات",
        "مشخصات برای مشتری ارسال شده است. پس از تأیید، پیشنهاد مالی را ثبت کنید.",
      );
    if (life.acceptedSpecificationRevision)
      return artist(
        "ارسال پیشنهاد مالی",
        "مشخصات تأیید شده است؛ قیمت، پیش‌پرداخت و زمان تحویل را در تب مشخصات و پیشنهاد ثبت کنید.",
        "agreement",
      );
    if (input.specificationStatus === "changes_requested")
      return artist(
        "اصلاح مشخصات ساخت",
        "درخواست مشتری را بررسی و نسخه تازه مشخصات را ارسال کنید.",
        "agreement",
      );
    if (input.nextActor === "customer")
      return wait(
        "منتظر پاسخ مشتری",
        "گفتگو یا درخواست تغییر ارسال شده است؛ پس از دریافت پاسخ، مشخصات را نهایی کنید.",
      );
    return artist(
      "گفتگو و آماده‌سازی مشخصات",
      "در صورت نیاز از تب پیام‌ها جزئیات را با مشتری هماهنگ کنید؛ سپس مشخصات ساخت را از تب مشخصات و پیشنهاد ارسال کنید.",
      "agreement",
    );
  }
  if (life.phase === "quote") {
    if (input.quoteStatus === "pending")
      return wait(
        "منتظر تأیید پیشنهاد مالی",
        "پس از پذیرش مشتری، مرحله پیش‌پرداخت آغاز می‌شود.",
      );
    return artist(
      "ثبت و ارسال پیشنهاد مالی",
      "قیمت، مبلغ پیش‌پرداخت و زمان ساخت را وارد کنید. مشتری پیشنهاد را می‌بیند و پس از پذیرش، امکان پرداخت دارد.",
      "agreement",
    );
  }
  if (life.phase === "deposit" || life.phase === "balance") {
    const deposit = life.phase === "deposit";
    const status = deposit ? life.depositStatus : life.balanceStatus;
    const label = deposit ? "پیش‌پرداخت" : "تسویه";
    if (status === "under_review")
      return finance(
        "بررسی رسید " + label,
        "رسید را در تب بررسی رسید تطبیق دهید.",
      );
    if (status === "processing")
      return finance(
        "در حال تأیید پرداخت",
        "تا مشخص شدن نتیجه پرداخت، مرحله بعد را آغاز نکنید.",
      );
    if (status === "verified")
      return {
        owner: "تیم رَد",
        title: label + " تأیید شده",
        description: "وضعیت سفارش را از مسیر تولید و ارسال پیگیری کنید.",
        tab: "production",
      };
    if (status === "refunded")
      return finance(
        "پرداخت بازگشت داده شده",
        "برای تعیین وضعیت بعدی با مسئول مالی هماهنگ کنید.",
      );
    return wait(
      "منتظر " + label,
      "تا ثبت و تأیید پرداخت مشتری، اقدام مرحله بعد را انجام ندهید.",
    );
  }
  if (life.phase === "making")
    return artist(
      "ساخت اثر",
      "مراحل ساخت و وضعیت اثر را از تب تولید و ارسال پیگیری کنید؛ به‌روزرسانی‌های ساخت در کارگاه هنرمند ثبت می‌شوند.",
      "production",
    );
  if (life.phase === "fulfillment")
    return artist(
      life.shipmentStatus === "dispatched"
        ? "پیگیری تحویل"
        : life.shipmentStatus === "delivered"
          ? "تکمیل سفارش"
          : "آماده‌سازی و ارسال",
      "وضعیت ارسال و تحویل را در تب تولید و ارسال بررسی کنید.",
      "production",
    );
  return {
    owner: "تیم رَد",
    title: "پیگیری سفارش",
    description: "وضعیت فعلی سفارش را بررسی کنید.",
  };
}

/** The artist enters whole toman; the negotiation wire contract is in rial. */
export function parseQuoteAmountToman(raw: FormDataEntryValue | null): number {
  const toman = Number(raw);
  if (
    typeof raw !== "string" ||
    !raw.trim() ||
    !Number.isSafeInteger(toman) ||
    toman < 0 ||
    !Number.isSafeInteger(toman * 10)
  ) {
    throw new Error("مبلغ را به صورت عدد صحیح و معتبر به تومان وارد کنید.");
  }
  return toman * 10;
}
