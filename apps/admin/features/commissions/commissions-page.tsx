"use client";

import { useAdminChrome } from "../../components/admin-shell";
import { AdminCommissions } from "../../components/admin-commissions";
import "../../components/orders/admin-orders.css";

export function CommissionsPage() {
  const { workspace, announce } = useAdminChrome();
  return (
    <AdminCommissions
      commissions={workspace.commissions}
      loading={
        !workspace.loadedKeys.has("commissions") &&
        !workspace.loadErrors.has("commissions")
      }
      loadError={workspace.loadErrors.has("commissions")}
      onRetry={() => workspace.retryResource("commissions")}
      canWrite={workspace.can("commission.write")}
      canAssign={workspace.can("commission.assign")}
      canReviewFinance={workspace.can("commission.finance.review")}
      canRefundFinance={workspace.can("commission.finance.refund")}
      canReconcileFinance={workspace.can("commission.finance.reconcile")}
      onNegotiation={async (id, command, operationId) => {
        try {
          await workspace.negotiateCommission(id, command, operationId);
          announce("نسخه جدید سفارش ذخیره شد.");
        } catch (error) {
          announce((error as Error).message);
          throw error;
        }
      }}
      onLoadArtists={workspace.listCommissionArtists}
      onAssignArtist={workspace.assignCommissionArtist}
      onLoadPaymentEvidence={workspace.listCommissionPaymentEvidence}
      onReviewPaymentEvidence={workspace.reviewCommissionPaymentEvidence}
      onLoadFinancialSummary={workspace.getCommissionFinancialSummary}
      onRequestRefund={workspace.requestCommissionRefund}
      onReviewRefund={workspace.reviewCommissionRefund}
      onLoadReconciliation={workspace.listCommissionReconciliation}
      onResolveAttempt={workspace.resolveCommissionPaymentAttempt}
      onLoadFinanceReceipts={workspace.listCommissionPaymentReceipts}
      onBeginReview={async (id) => {
        try {
          await workspace.beginCommissionReview(id);
        } catch (error) {
          announce((error as Error).message);
          throw error;
        }
      }}
      onDecide={async (input) => {
        try {
          await workspace.decideCommission(input);
          announce("تصمیم برای مشتری ارسال شد.");
        } catch (error) {
          announce((error as Error).message);
          throw error;
        }
      }}
      onMessage={async (id, body, internal, operationId) => {
        try {
          await workspace.messageCommission(id, body, internal, operationId);
          announce(
            internal ? "یادداشت داخلی ثبت شد." : "پیام برای مشتری ارسال شد.",
          );
        } catch (error) {
          announce((error as Error).message);
          throw error;
        }
      }}
    />
  );
}
