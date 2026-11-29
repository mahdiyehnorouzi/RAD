"use client";

import { useEffect, useState } from "react";
import { useAdminChrome } from "../../components/admin-shell";
import { AdminOrders } from "../../components/orders/admin-orders";
import "../../components/orders/admin-orders.css";
import type { DamageReview } from "../../components/admin-damage-report";
import type { AdminContactMessage } from "../../lib/admin-data";

export function OrdersPage() {
  const { workspace, announce, handedOrderId, clearHandedOrder } =
    useAdminChrome();
  const [focusOrderId, setFocusOrderId] = useState<string | null>(null);

  useEffect(() => {
    if (!handedOrderId) return;
    const id = handedOrderId;
    const frame = window.requestAnimationFrame(() => {
      setFocusOrderId(id);
      clearHandedOrder();
      document
        .getElementById(`order-${id}`)
        ?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [handedOrderId, clearHandedOrder]);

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
    <AdminOrders
      orders={workspace.orders}
      products={workspace.products}
      focusOrderId={focusOrderId}
      loading={
        !workspace.loadedKeys.has("orders") &&
        !workspace.loadErrors.has("orders")
      }
      loadError={workspace.loadErrors.has("orders")}
      onRetry={() => workspace.retryResource("orders")}
      messages={workspace.messages}
      onSetMessageStatus={async (id, status: AdminContactMessage["status"]) => {
        await workspace.setMessageStatus(id, status);
        announce(
          status === "resolved"
            ? "پیام رسیدگی‌شده ثبت شد."
            : "پیام دوباره باز شد.",
        );
      }}
      onReplyMessage={async (id, body) => {
        await workspace.replyToMessage(id, body);
        announce("پاسخ برای مشتری ارسال شد.");
      }}
      damageReports={workspace.damageReports}
      onReviewDamage={reviewDamage}
      canWrite={workspace.can("order.write")}
      onChange={async (order) => {
        try {
          await workspace.updateOrder(order);
          announce("وضعیت سفارش ذخیره شد.");
        } catch (error) {
          announce((error as Error).message);
        }
      }}
      onApprovePayment={async (id) => {
        try {
          await workspace.approvePayment(id);
          announce("پرداخت تأیید شد و به مشتری اطلاع داده شد.");
          return true;
        } catch (error) {
          announce((error as Error).message);
          return false;
        }
      }}
      onRejectPayment={async (id, reason) => {
        try {
          await workspace.rejectPayment(id, reason);
          announce("پرداخت رد شد و اثر به فروشگاه برگشت.");
          return true;
        } catch (error) {
          announce((error as Error).message);
          return false;
        }
      }}
    />
  );
}
