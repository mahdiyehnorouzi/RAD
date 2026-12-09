export type StoredNoticeKind =
  | "favorite"
  | "cart"
  | "welcome"
  | "order"
  | "order_confirmed"
  | "order_rejected"
  | "commission_approved"
  | "commission_declined"
  | "commission_change"
  | "commission_message"
  | "commission_quote"
  | "commission_pre_kiln"
  | "commission_firing"
  | "commission_balance"
  | "commission_shipped"
  | "commission_assigned"
  | "commission_deposit_verified"
  | "commission_receipt_submitted"
  | "commission_receipt_approved"
  | "commission_receipt_rejected"
  | "commission_payment_reconciliation"
  | "commission_settlement_requested"
  | "commission_settlement_verified"
  | "commission_refund_updated";

export type CommissionNoticeKind = Extract<
  StoredNoticeKind,
  | "commission_approved"
  | "commission_declined"
  | "commission_change"
  | "commission_message"
  | "commission_quote"
  | "commission_pre_kiln"
  | "commission_firing"
  | "commission_balance"
  | "commission_shipped"
  | "commission_assigned"
  | "commission_deposit_verified"
  | "commission_receipt_submitted"
  | "commission_receipt_approved"
  | "commission_receipt_rejected"
  | "commission_payment_reconciliation"
  | "commission_settlement_requested"
  | "commission_settlement_verified"
  | "commission_refund_updated"
>;

/** Map a stage transition to a customer-facing notice (if any). */
export function noticeForStageChange(
  previousStage: string | undefined,
  nextStage: string,
): CommissionNoticeKind | null {
  if (!previousStage || previousStage === nextStage) return null;
  switch (nextStage) {
    case "approval_deposit":
      return "commission_quote";
    case "pre_kiln":
      return "commission_pre_kiln";
    case "reveal":
      return "commission_firing";
    case "shipping":
      return "commission_balance";
    case "complete":
      return "commission_shipped";
    default:
      return null;
  }
}
