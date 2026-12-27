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
}) {
  return (
    input.stage === "design_submitted" ||
    (input.stage === "feasibility" && input.nextActor === "artist")
  );
}

export function commissionDetailTabs(input: {
  stage: string;
  nextActor: string;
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
