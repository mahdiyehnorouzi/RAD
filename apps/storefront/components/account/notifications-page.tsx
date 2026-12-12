"use client";

import Link from "next/link";
import { useEffect } from "react";
import { logRecovered } from "@/lib/log";
import { Bell, CheckCheck } from "lucide-react";
import { isArtistNotice, type Notice } from "@rad/types";
import { productCopy } from "@/lib/catalog/products";
import { useCatalog } from "@/components/catalog";
import { useCommerce } from "@/components/commerce";
import { useLocale } from "@/components/i18n";
import { AccountShell } from "./account-shell";
import { AccountHeading } from "./account-heading";
import { NOTICE_ICON } from "./const";
import { CardListSkeleton } from "@/components/ui/skeleton";
import "./notifications-page.css";

function noticeHref(notice: Notice) {
  if (notice.kind.startsWith("commission") && notice.productSlug) {
    if (notice.kind === "commission_assigned")
      return `/workshop/${notice.productSlug}`;
    return `/making/${notice.productSlug}`;
  }
  if (notice.kind.startsWith("order")) return "/orders";
  return null;
}

export function NotificationsPage({
  embedded = false,
}: {
  embedded?: boolean;
}) {
  const {
    notices,
    unread,
    markAllRead,
    markNoticeRead,
    refreshNotices,
    ready,
  } = useCommerce();
  useEffect(() => {
    void refreshNotices();
  }, [refreshNotices]);
  const artistNotices = notices.filter((notice) => isArtistNotice(notice.kind));
  const { locale, t, href } = useLocale();
  const { getProduct } = useCatalog();

  const noticeText = (notice: Notice) => {
    const product = getProduct(notice.productSlug ?? "");
    const name = product ? productCopy(product, locale).name : "";
    if (notice.kind === "favorite") return `${t("noticeFavorite")} ${name}`;
    if (notice.kind === "cart") return `${t("noticeCart")} ${name}`;
    if (notice.kind === "order") return t("noticeOrder");
    if (notice.kind === "order_confirmed") return t("noticeOrderConfirmed");
    if (notice.kind === "order_rejected") return t("noticeOrderRejected");
    if (notice.kind === "commission_approved")
      return t("noticeCommissionApproved");
    if (notice.kind === "commission_declined")
      return t("noticeCommissionDeclined");
    if (notice.kind === "commission_change") return t("noticeCommissionChange");
    if (notice.kind === "commission_message")
      return t("noticeCommissionMessage");
    if (notice.kind === "commission_quote") return t("noticeCommissionQuote");
    if (notice.kind === "commission_pre_kiln")
      return t("noticeCommissionPreKiln");
    if (notice.kind === "commission_firing") return t("noticeCommissionFiring");
    if (notice.kind === "commission_balance")
      return t("noticeCommissionBalance");
    if (notice.kind === "commission_shipped")
      return t("noticeCommissionShipped");
    if (notice.kind === "commission_assigned")
      return "یک سفارش اختصاصی به شما واگذار شد.";
    if (notice.kind === "commission_deposit_verified")
      return t("noticeCommissionDepositVerified");
    if (notice.kind === "commission_receipt_submitted")
      return t("noticeCommissionReceiptSubmitted");
    if (notice.kind === "commission_receipt_approved")
      return t("noticeCommissionReceiptApproved");
    if (notice.kind === "commission_receipt_rejected")
      return t("noticeCommissionReceiptRejected");
    if (notice.kind === "commission_payment_reconciliation")
      return t("noticeCommissionPaymentReconciliation");
    if (notice.kind === "commission_settlement_requested")
      return t("noticeCommissionSettlementRequested");
    if (notice.kind === "commission_settlement_verified")
      return t("noticeCommissionSettlementVerified");
    if (notice.kind === "commission_refund_updated")
      return t("noticeCommissionRefundUpdated");
    if (notice.kind === "commission_production_started")
      return t("noticeCommissionProductionStarted");
    if (notice.kind === "commission_production_progress")
      return t("noticeCommissionProductionProgress");
    if (notice.kind === "commission_feedback_requested")
      return t("noticeCommissionFeedbackRequested");
    if (notice.kind === "commission_delay_reported")
      return t("noticeCommissionDelayReported");
    if (notice.kind === "commission_change_proposed")
      return t("noticeCommissionChangeProposed");
    if (notice.kind === "commission_change_decided")
      return t("noticeCommissionChangeDecided");
    if (notice.kind === "commission_production_suspended")
      return t("noticeCommissionProductionSuspended");
    if (notice.kind === "commission_remake_requested")
      return t("noticeCommissionRemakeRequested");
    if (notice.kind === "commission_dispute_updated")
      return t("noticeCommissionDisputeUpdated");
    if (notice.kind === "commission_artwork_ready")
      return t("noticeCommissionArtworkReady");
    if (notice.kind === "commission_artwork_revealed")
      return t("noticeCommissionArtworkRevealed");
    if (notice.kind === "commission_packaging_completed")
      return t("noticeCommissionPackagingCompleted");
    if (notice.kind === "commission_dispatched")
      return t("noticeCommissionDispatched");
    if (notice.kind === "commission_delivery_confirmed")
      return t("noticeCommissionDeliveryConfirmed");
    if (notice.kind === "commission_damage_reported")
      return t("noticeCommissionDamageReported");
    if (notice.kind === "commission_completed")
      return t("noticeCommissionCompleted");
    return t("noticeWelcome");
  };

  const time = new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
  });

  const page = (
    <section className="notifications-page section">
      <AccountHeading
        icon={Bell}
        title={t("notifications")}
        body={t("notificationsBody")}
        action={
          unread > 0 ? (
            <button
              className="account-button account-button--quiet"
              type="button"
              onClick={() => {
                void markAllRead().catch((error) =>
                  logRecovered("notices", error),
                );
              }}
            >
              <CheckCheck aria-hidden="true" strokeWidth={1.6} />
              {t("markAllRead")}
            </button>
          ) : null
        }
      />
      {!ready ? (
        <CardListSkeleton count={4} />
      ) : artistNotices.length ? (
        <ul className="account-list notifications-list">
          {artistNotices.map((notice) => {
            const target = noticeHref(notice);
            const Icon = NOTICE_ICON[notice.kind] ?? Bell;
            const body = (
              <>
                <span className="account-badge" aria-hidden="true">
                  <Icon strokeWidth={1.6} />
                </span>
                <span className="notice-text">{noticeText(notice)}</span>
                <time dateTime={new Date(notice.createdAt).toISOString()}>
                  {time.format(notice.createdAt)}
                </time>
              </>
            );
            return (
              <li
                key={notice.id}
                className={notice.read ? undefined : "unread"}
              >
                {target ? (
                  <Link
                    href={href(target)}
                    onClick={() => {
                      if (!notice.read) {
                        void markNoticeRead(notice.id).catch((error) =>
                          logRecovered("notices", error),
                        );
                      }
                    }}
                  >
                    {body}
                  </Link>
                ) : (
                  <div>{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="account-empty">
          <p>{t("noNotifications")}</p>
        </div>
      )}
    </section>
  );
  if (embedded) return page;
  return <AccountShell requireAuth>{page}</AccountShell>;
}
