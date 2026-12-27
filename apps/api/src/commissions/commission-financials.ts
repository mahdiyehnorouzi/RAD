import { BadRequestException, ConflictException } from "@nestjs/common";
import type { CommissionFinancialSummary } from "@rad/types";

export type AcceptedCommissionAgreement = {
  quoteRevision: number;
  totalToman: number;
  depositToman: number;
};

export type CommissionLedgerEntry = {
  eventType: "payment_verified" | "refund_completed" | "adjustment";
  kind: "deposit" | "balance" | "adjustment";
  amountToman: number;
  details?: Record<string, unknown> | null;
};

function safePositiveInt(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

export function acceptedCommissionAgreement(
  payload: unknown,
  acceptedRevision?: number,
): AcceptedCommissionAgreement {
  if (!payload || typeof payload !== "object")
    throw new ConflictException("توافق مالی تأییدشده پیدا نشد.");
  const record = payload as Record<string, unknown>;
  const snapshot = record.approvedSnapshot as
    { approvedAt?: unknown; quote?: Record<string, unknown> } | undefined;
  const quote = snapshot?.quote;
  const total = quote?.priceToman;
  const deposit = quote?.depositToman;
  // Some accepted Phase 3 fixtures and early persisted snapshots omit the
  // duplicate quote revision inside the immutable payload. The lifecycle's
  // acceptedQuoteRevision is server-owned and immutable after acceptance, so
  // it is the only safe compatibility fallback; current quote revision is
  // never used here.
  const revision = quote?.quoteRevision ?? acceptedRevision;
  if (
    typeof snapshot?.approvedAt !== "number" ||
    !safePositiveInt(total) ||
    !safePositiveInt(deposit) ||
    deposit > total ||
    !safePositiveInt(revision)
  )
    throw new ConflictException(
      "مبلغ توافق از نسخه تأییدشده قابل محاسبه نیست.",
    );
  return { quoteRevision: revision, totalToman: total, depositToman: deposit };
}

export function calculateCommissionFinancialSummary(
  agreement: AcceptedCommissionAgreement,
  entries: CommissionLedgerEntry[],
  blocked = false,
): CommissionFinancialSummary {
  if (
    !safePositiveInt(agreement.totalToman) ||
    !safePositiveInt(agreement.depositToman) ||
    agreement.depositToman > agreement.totalToman
  )
    throw new BadRequestException("توافق مالی معتبر نیست.");
  let depositPaid = 0;
  let balancePaid = 0;
  let depositRefunded = 0;
  let balanceRefunded = 0;
  let adjustment = 0;
  for (const entry of entries) {
    if (!safePositiveInt(entry.amountToman))
      throw new ConflictException("رویداد مالی نامعتبر است.");
    if (entry.eventType === "payment_verified") {
      if (entry.kind === "deposit") depositPaid += entry.amountToman;
      if (entry.kind === "balance") balancePaid += entry.amountToman;
    } else if (entry.eventType === "refund_completed") {
      if (entry.kind === "deposit") depositRefunded += entry.amountToman;
      else if (entry.kind === "balance") balanceRefunded += entry.amountToman;
    } else {
      adjustment +=
        entry.details?.direction === "increase_outstanding"
          ? entry.amountToman
          : -entry.amountToman;
    }
    if (
      ![
        depositPaid,
        balancePaid,
        depositRefunded,
        balanceRefunded,
        adjustment,
      ].every(Number.isSafeInteger)
    )
      throw new ConflictException("جمع مبالغ مالی از محدوده امن بیشتر است.");
  }
  const refunded = depositRefunded + balanceRefunded;
  const netPaid = depositPaid + balancePaid - refunded;
  // Accepted amendments adjust what is collectible. The approved quote snapshot stays unchanged.
  const contractualTotal = agreement.totalToman + adjustment;
  const balanceCapacity = contractualTotal - agreement.depositToman;
  const outstanding = Math.max(0, contractualTotal - netPaid);
  const verifiedDeposit = Math.max(0, depositPaid - depositRefunded);
  const verifiedBalance = Math.max(0, balancePaid - balanceRefunded);
  const requiresReconciliation =
    !Number.isSafeInteger(contractualTotal) ||
    contractualTotal <= 0 ||
    balanceCapacity < 0 ||
    netPaid > contractualTotal ||
    depositPaid > agreement.depositToman ||
    balancePaid > balanceCapacity;
  return {
    currency: "TOMAN",
    totalToman: agreement.totalToman,
    requiredDepositToman: agreement.depositToman,
    verifiedDepositToman: verifiedDeposit,
    verifiedBalanceToman: verifiedBalance,
    refundedToman: refunded,
    outstandingToman: outstanding,
    depositSettled: verifiedDeposit >= agreement.depositToman,
    fullySettled: outstanding === 0 && !requiresReconciliation,
    productionAllowed: !blocked && verifiedDeposit >= agreement.depositToman,
    shippingAllowed: !blocked && outstanding === 0 && !requiresReconciliation,
    requiresReconciliation,
  };
}

/** Amount still collectible for this stage from the current ledger, never the raw quote. */
export function payableCommissionAmount(
  agreement: AcceptedCommissionAgreement,
  summary: CommissionFinancialSummary,
  kind: "deposit" | "balance",
): number {
  const amount =
    kind === "deposit"
      ? agreement.depositToman - summary.verifiedDepositToman
      : summary.outstandingToman;
  if (!Number.isSafeInteger(amount) || amount <= 0) return 0;
  return amount;
}
