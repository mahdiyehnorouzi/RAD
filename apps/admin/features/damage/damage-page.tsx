"use client";

import { useAdminChrome } from "../../components/admin-shell";
import { AdminDamageReports } from "../../components/admin-damage-reports";
import type { DamageReview } from "../../components/admin-damage-report";

export function DamagePage() {
  const { workspace, announce, openOrder } = useAdminChrome();
  const reviewDamage = async (id: string, review: DamageReview) => {
    try {
      await workspace.reviewDamageReport(id, review);
      announce(
        review.status === "reviewing"
          ? "گزارش آسیب در حال بررسی است."
          : "تصمیم گزارش آسیب ثبت شد و مشتری آن را در صفحه‌ی سفارش می‌بیند.",
      );
      return true;
    } catch (error) {
      announce((error as Error).message);
      return false;
    }
  };
  return (
    <AdminDamageReports
      reports={workspace.damageReports}
      loading={
        !workspace.loadedKeys.has("damageReports") &&
        !workspace.loadErrors.has("damageReports")
      }
      loadError={workspace.loadErrors.has("damageReports")}
      onRetry={() => workspace.retryResource("damageReports")}
      orders={workspace.orders}
      canWrite={workspace.can("order.write")}
      onReview={reviewDamage}
      onOpenOrder={openOrder}
    />
  );
}
