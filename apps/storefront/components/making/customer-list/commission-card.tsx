"use client";

import Link from "next/link";
import { presentCustomerCommission, type CustomerAction } from "@rad/types";
import type { MakingCommission } from "@/components/making/type";
import { copy } from "@/lib/making";
import { useLocale } from "@/components/i18n";
import { useCommerce } from "@/components/commerce";
import { safeAttachmentSrc } from "../brief-display";

const ACTION: Record<CustomerAction, { fa: string; en: string }> = {
  conversation: { fa: "گفتگو با هنرمند", en: "Talk with the artist" },
  review_specification: { fa: "بررسی مشخصات", en: "Review the specification" },
  review_quote: { fa: "بررسی پیشنهاد", en: "Review the proposal" },
  pay_deposit: { fa: "پرداخت پیش‌پرداخت", en: "Pay the deposit" },
  pay_balance: { fa: "تسویه نهایی", en: "Settle the balance" },
  confirm_address: { fa: "تأیید آدرس", en: "Confirm the address" },
  confirm_delivery: { fa: "تأیید دریافت اثر", en: "Confirm receipt" },
  view_artwork: { fa: "مشاهده اثر نهایی", en: "View the finished work" },
};

export function CommissionCard({
  commission,
  hrefBase,
}: {
  commission: MakingCommission;
  hrefBase: string;
}) {
  const { locale, href, t } = useLocale();
  const { notices } = useCommerce();
  const view = presentCustomerCommission({
    lifecycle: commission.lifecycle,
    legacyStage: commission.lifecycle ? null : commission.stage,
    pendingSpecification: commission.specifications?.some(
      (item) => item.status === "submitted",
    ),
    pendingQuote: commission.quotes?.some((item) => item.status === "pending"),
  });
  const unread = notices.filter(
    (notice) =>
      !notice.read &&
      notice.kind === "commission_message" &&
      notice.productSlug === commission.id,
  ).length;
  const thumb = safeAttachmentSrc(
    commission.brief.image ?? commission.brief.images?.[0],
  );
  const latest = [...commission.messages]
    .reverse()
    .find((item) => !item.internal);
  const done = view.notices.includes("completed");
  return (
    <article className="making-card" data-complete={done || undefined}>
      {thumb ? <img className="making-card-thumb" src={thumb} alt="" /> : null}
      <header>
        <span className="eyebrow">{commission.id}</span>
        <h2>{copy(commission.title, locale)}</h2>
        <p>{view.label[locale]}</p>
        {view.primaryAction ? (
          <p>{ACTION[view.primaryAction][locale]}</p>
        ) : latest ? (
          <p>{copy(latest.body, locale)}</p>
        ) : null}
        {unread > 0 && (
          <p className="order-type-label" role="status">
            {t("unreadCount", { count: String(unread) })}
          </p>
        )}
      </header>
      <Link
        className="button outline"
        href={href(`${hrefBase}/${commission.id}`)}
      >
        {done
          ? locale === "fa"
            ? "دیدن سفارش تمام‌شده"
            : "View the finished order"
          : t("makingPathTitle")}
      </Link>
    </article>
  );
}
