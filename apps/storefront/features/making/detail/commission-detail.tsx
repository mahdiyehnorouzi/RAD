"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  presentCustomerCommission,
  type CustomerAction,
  type CommissionProductionView,
} from "@rad/types";
import { copy, formatWhen, isDemoCommission } from "@/lib/making";
import { useMaking } from "@/hooks/use-making-workspace";
import { useCommerce } from "@/components/commerce";
import { useLocale } from "@/components/i18n";
import { ButtonLink } from "@/components/ui/button-link";
import { ApiError, fetchCommission, isNetworkError } from "@/lib/api";
import {
  fetchCommissionPaymentSummary,
  type CommissionPaymentSummary,
} from "@/lib/api/commissions";
import { api } from "@/lib/api/client";
import { AccountShell } from "@/components/account/account-shell";
import { Button, CardListSkeleton, Tabs } from "@rad/ui";
import type { MakingCommission } from "@/components/making/type";
import { CustomerBrief } from "@/components/making/customer-detail/customer-brief";
import { CommissionNegotiationPanel } from "@/components/making/negotiation-panel";
import { CustomerMakingSidebar } from "@/components/making/customer-detail/customer-sidebar";
import { CommissionPaymentPanel } from "@/components/making/customer-detail/commission-payment-panel";
import { CommissionProductionPanel } from "@/components/making/customer-detail/commission-production-panel";
import { selectCommissionDetail } from "@/components/making/customer-detail/select-commission-detail";
import { unreadMessageIds } from "@/components/making/customer-detail/customer-sidebar/unread-messages";
import "@/components/making/customer-detail/customer-detail.css";
import {
  commissionDetailFetchKey,
  readCommissionTab,
  writeCommissionTabHash,
  type CustomerDetailTab,
} from "./commission-tabs";
import {
  assignedArtistDisplay,
  commissionCategoryLabel,
} from "@/lib/making/commission-summary";
import { CommissionJourneyTimeline } from "./commission-journey";
import { StudioIcon } from "@/features/studio";
import styles from "./commission-detail.module.css";

const TAB_LABEL: Record<CustomerDetailTab, { fa: string; en: string }> = {
  summary: { fa: "خلاصه", en: "Summary" },
  journey: { fa: "مسیر اثر", en: "Journey" },
  conversation: { fa: "گفتگو", en: "Conversation" },
  agreement: { fa: "توافق و پرداخت", en: "Agreement and payment" },
};

const ACTION_LABEL: Record<CustomerAction, { fa: string; en: string }> = {
  conversation: { fa: "گفتگو با هنرمند", en: "Talk with the artist" },
  review_specification: { fa: "بررسی مشخصات", en: "Review the specification" },
  review_quote: { fa: "بررسی پیشنهاد", en: "Review the proposal" },
  pay_deposit: { fa: "پرداخت پیش‌پرداخت", en: "Pay the deposit" },
  pay_balance: { fa: "تسویه نهایی", en: "Settle the balance" },
  confirm_address: { fa: "تأیید آدرس", en: "Confirm the address" },
  confirm_delivery: { fa: "تأیید دریافت اثر", en: "Confirm receipt" },
  view_artwork: { fa: "مشاهده اثر نهایی", en: "View the finished work" },
};

const ACTION_TAB: Record<CustomerAction, CustomerDetailTab> = {
  conversation: "conversation",
  review_specification: "agreement",
  review_quote: "agreement",
  pay_deposit: "agreement",
  pay_balance: "agreement",
  confirm_address: "journey",
  confirm_delivery: "journey",
  view_artwork: "journey",
};

function actionTab(action: CustomerAction): CustomerDetailTab {
  return ACTION_TAB[action];
}

export function CustomerMakingDetail({ id }: { id: string }) {
  const { get, ready, refreshCommission, commissions } = useMaking();
  const { user, notices } = useCommerce();
  const { locale, href, t } = useLocale();
  const demo = isDemoCommission(id);
  const [remote, setRemote] = useState<MakingCommission | undefined>();
  const [detailError, setDetailError] = useState<
    "missing" | "denied" | "failed" | null
  >(null);
  const [paymentSummary, setPaymentSummary] = useState<{
    key: string;
    data: CommissionPaymentSummary;
  } | null>(null);
  const [productionSnapshot, setProductionSnapshot] = useState<{
    key: string;
    data: CommissionProductionView;
  } | null>(null);
  const [tab, setTab] = useState<CustomerDetailTab>("summary");
  const [seen, setSeen] = useState<Record<CustomerDetailTab, boolean>>({
    summary: true,
    journey: false,
    conversation: false,
    agreement: false,
  });
  const commission = selectCommissionDetail(get(id), remote);
  const fa = locale === "fa";
  const productionKey =
    commission?.lifecycle &&
    ["making", "balance", "fulfillment", "delivered"].includes(
      commission.lifecycle.phase,
    )
      ? `${user?.id ?? ""}:${id}:${commission.lifecycle.revision}`
      : null;
  const production =
    productionSnapshot?.key === productionKey
      ? productionSnapshot?.data
      : undefined;
  useEffect(() => {
    if (demo || !user?.id || !productionKey) return;
    let cancelled = false;
    void api<CommissionProductionView>(`/commissions/${id}/production`, {
      cache: "no-store",
    })
      .then((data) => {
        if (!cancelled) setProductionSnapshot({ key: productionKey, data });
      })
      .catch(() => {
        if (!cancelled) setProductionSnapshot(null);
      });
    return () => {
      cancelled = true;
    };
  }, [demo, id, user?.id, productionKey]);
  const paymentKey =
    commission?.lifecycle && commission.approvedSnapshot?.quote
      ? `${user?.id ?? ""}:${id}:${commission.lifecycle.revision}`
      : null;
  const paymentData =
    paymentSummary?.key === paymentKey ? paymentSummary?.data : undefined;

  useEffect(() => {
    if (demo || !user?.id || !paymentKey) return;
    let cancelled = false;
    void fetchCommissionPaymentSummary(id)
      .then((data) => {
        if (!cancelled) setPaymentSummary({ key: paymentKey, data });
      })
      .catch(() => {
        if (!cancelled) setPaymentSummary(null);
      });
    return () => {
      cancelled = true;
    };
  }, [demo, id, user?.id, paymentKey]);

  useEffect(() => {
    const apply = () => {
      const next = readCommissionTab(
        window.location.search,
        window.location.hash,
      );
      setTab(next);
      setSeen((current) =>
        current[next] ? current : { ...current, [next]: true },
      );
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, []);

  const userId = user?.id ?? "";
  /* commission-fetch */
  useEffect(() => {
    const requestKey = commissionDetailFetchKey(id, userId);
    if (demo || !requestKey) return;
    let cancelled = false;
    setDetailError(null);
    fetchCommission(id)
      .then((item) => {
        if (!cancelled) setRemote(item);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiError && error.status === 404) {
          setDetailError("missing");
        } else if (
          error instanceof ApiError &&
          (error.status === 401 || error.status === 403)
        ) {
          setDetailError("denied");
        } else {
          setDetailError(isNetworkError(error) ? "failed" : "failed");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [demo, id, userId]);
  /* commission-fetch-end */

  useEffect(() => {
    if (get(id))
      setDetailError((current) => (current === "missing" ? null : current));
  }, [get, id, commissions]);

  function selectTab(next: CustomerDetailTab) {
    writeCommissionTabHash(next);
    setSeen((current) =>
      current[next] ? current : { ...current, [next]: true },
    );
    setTab(next);
  }

  const wrap = (children: ReactNode) =>
    demo ? (
      children
    ) : (
      <AccountShell requireAuth commissionDetail>
        {children}
      </AccountShell>
    );

  if (!ready || (!demo && user && !commission && !detailError)) {
    return wrap(
      <section className="making-page section">
        <CardListSkeleton count={2} />
      </section>,
    );
  }
  if (!commission || detailError === "denied") {
    const denied = detailError === "denied";
    const failed = detailError === "failed";
    return wrap(
      <section className="making-page section">
        <div className="account-empty making-empty" role="status">
          <h2>
            {denied
              ? fa
                ? "به این سفارش دسترسی نداری"
                : "You cannot open this order"
              : failed
                ? fa
                  ? "سفارش بارگذاری نشد"
                  : "The order could not be loaded"
                : t("makingDetailMissingTitle")}
          </h2>
          <p>
            {denied
              ? fa
                ? "این لینک مربوط به حساب دیگری است یا دسترسی برداشته شده."
                : "This link belongs to another account or access was removed."
              : failed
                ? t("makingListErrorBody")
                : t("makingDetailMissingBody")}
          </p>
          {failed ? (
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                setDetailError(null);
                void fetchCommission(id)
                  .then(setRemote)
                  .catch(() => setDetailError("failed"));
              }}
            >
              {t("makingRetry")}
            </Button>
          ) : (
            <>
              <ButtonLink href="/account/making">{t("makingBack")}</ButtonLink>
              <ButtonLink href="/studio" outline>
                {t("startCustomOrder")}
              </ButtonLink>
            </>
          )}
        </div>
      </section>,
    );
  }

  const view = presentCustomerCommission({
    lifecycle: commission.lifecycle,
    legacyStage: commission.lifecycle ? null : commission.stage,
    pendingSpecification: commission.specifications?.some(
      (item) => item.status === "submitted",
    ),
    pendingQuote: commission.quotes?.some(
      (item) => item.status === "pending" && item.validUntil > Date.now(),
    ),
    production:
      production?.queueBucket === "delayed"
        ? "delayed"
        : production?.queueBucket === "paused"
          ? "paused"
          : production?.queueBucket === "in_production"
            ? "active"
            : null,
    dispute: production?.cases.some(
      (item) => item.blocking && item.status !== "resolved",
    ),
    refund: paymentData?.refunds.some((item) => item.status === "pending")
      ? "pending"
      : paymentData?.refunds.some((item) => item.status === "completed")
        ? "completed"
        : null,
  });
  const artistState = assignedArtistDisplay(commission);
  const categoryLabel = commissionCategoryLabel(commission.brief, locale);
  const latest = [...commission.messages]
    .reverse()
    .find((item) => !item.internal);
  const quote = commission.approvedSnapshot?.quote;
  const money = paymentData?.financial;
  const windowLabel = production?.estimatedCompletionAt
    ? formatWhen(production.estimatedCompletionAt, locale)
    : completionLabel(quote?.completionWindow, locale);
  const latestProgress = production?.updates
    .filter((item) => item.visibility === "customer")
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  const showEstimate = Boolean(windowLabel) || view.index >= 5;
  const action =
    production &&
    view.primaryAction === "confirm_address" &&
    !production.actions.includes("confirm_address")
      ? null
      : production &&
          view.primaryAction === "confirm_delivery" &&
          !production.actions.includes("confirm_delivery")
        ? null
        : money?.requiresReconciliation &&
            (view.primaryAction === "pay_deposit" ||
              view.primaryAction === "pay_balance")
          ? null
          : view.primaryAction;
  const submitted =
    view.id === "request" && view.heading.fa === "ایده‌ت به دستمون رسید!";
  const heading = submitted
    ? fa
      ? "ایده‌ات به دستمون رسید!"
      : "Your idea has reached us."
    : view.heading[locale];
  const description = submitted
    ? fa
      ? "تیم رَد ایده‌ات رو بررسی می‌کنه."
      : "The RAD team is reviewing your idea."
    : view.description[locale];
  const waitingCopy = submitted
    ? fa
      ? "فعلاً کاری از طرف تو لازم نیست."
      : "Nothing is needed from you for now."
    : fa
      ? "کاری از طرف تو لازم نیست."
      : "Nothing is needed from you.";
  const unreadCount = unreadMessageIds(notices, commission.id).size;
  const conversationLabel =
    unreadCount > 0
      ? `${TAB_LABEL.conversation[locale]} (${unreadCount})`
      : TAB_LABEL.conversation[locale];
  const reconciliationNotice = fa
    ? "وضعیت بانک و سامانه در حال تطبیق است. دوباره پرداخت نکنید."
    : "The bank and the ledger are being matched. Do not pay again.";
  const financialNotices = [
    ...noticeCopy(view.notices, locale),
    ...(paymentData?.receipts.some((item) => item.status === "pending_review")
      ? [
          fa
            ? "رسید در حال بررسی است و هنوز پرداخت تأییدشده حساب نمی‌شود."
            : "A receipt is in review and is not counted as verified.",
        ]
      : []),
    ...(money?.requiresReconciliation ? [reconciliationNotice] : []),
  ].filter((item, index, list) => list.indexOf(item) === index);

  return wrap(
    <section className="making-page making-detail section">
      {detailError === "failed" ? (
        <p className={styles.quiet} role="status">
          {fa
            ? "تازه‌سازی ناموفق بود. همین نسخهٔ ذخیره‌شده را می‌بینی."
            : "Refresh failed. The saved version stays on screen."}
        </p>
      ) : null}
      <div
        className={styles.layout}
        data-journey={tab === "journey" ? "true" : undefined}
      >
        <header className={styles.header}>
          <a className={styles.back} href={href("/account/making")}>
            {fa ? "سفارش‌های من / سفارش اختصاصی" : "My orders / Custom order"}
          </a>
          <div className={styles.heading}>
            <h1>{fa ? "سفارش اختصاصی من" : "My custom order"}</h1>
            <h2 className={styles.orderTitle}>
              {copy(commission.title, locale)}
            </h2>
            <dl className={styles.identity}>
              <div>
                <dt>{fa ? "شماره سفارش" : "Order number"}</dt>
                <dd className={styles.ltr}>{commission.id}</dd>
              </div>
              {categoryLabel ? (
                <div>
                  <StudioIcon name="layers" size={14} />
                  <dt>{fa ? "دسته‌بندی" : "Category"}</dt>
                  <dd>{categoryLabel}</dd>
                </div>
              ) : null}
              {commission.createdAt ? (
                <div>
                  <StudioIcon name="calendar" size={14} />
                  <dt>{fa ? "تاریخ ثبت" : "Submitted"}</dt>
                  <dd>{formatWhen(commission.createdAt, locale)}</dd>
                </div>
              ) : null}
            </dl>
          </div>
        </header>
        <aside className={styles.journeyAside}>
          <CommissionJourneyTimeline
            commission={commission}
            variant="sidebar"
          />
        </aside>
        <div className={styles.mainColumn}>
          <StatusCard
            locale={locale}
            index={view.index}
            label={view.label[locale]}
            heading={heading}
            description={description}
            action={action ? ACTION_LABEL[action][locale] : null}
            waiting={!action && view.responsible !== "none"}
            waitingCopy={waitingCopy}
            onAction={action ? () => selectTab(actionTab(action)) : undefined}
          />

          {financialNotices.length ? (
            <div className={styles.notices}>
              {financialNotices.map((item) => (
                <p key={item} className={styles.notice} role="status">
                  <StudioIcon name="info" size={18} />
                  <span>{item}</span>
                </p>
              ))}
            </div>
          ) : null}

          <Tabs
            className={styles.tabs}
            ariaLabel={fa ? "بخش‌های سفارش" : "Order sections"}
            value={tab}
            onChange={selectTab}
            items={(
              ["summary", "journey", "conversation", "agreement"] as const
            ).map((item) => ({
              id: item,
              label:
                item === "conversation"
                  ? conversationLabel
                  : TAB_LABEL[item][locale],
              panelId: `commission-panel-${item}`,
            }))}
          />

          <div className={styles.panels}>
            <div
              id="commission-panel-summary"
              className={styles.panel}
              role="tabpanel"
              aria-labelledby="tab-summary"
              hidden={tab !== "summary"}
            >
              <CustomerBrief commission={commission} />
              <section className={styles.artistCard}>
                <h3>{fa ? "هنرمند سفارش" : "Order artist"}</h3>
                {artistState.assigned && artistState.name ? (
                  <>
                    <p className={styles.artistName}>{artistState.name}</p>
                    <p className={styles.quiet}>
                      {fa
                        ? "هنرمند مسئول ساخت اثر توست و در طول مسیر همراهت خواهد بود."
                        : "Your artist is responsible for making the piece and stays with you along the way."}
                    </p>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => selectTab("conversation")}
                    >
                      {fa ? "گفتگو با هنرمند" : "Talk with the artist"}
                    </Button>
                  </>
                ) : (
                  <p className={styles.quiet}>
                    {fa
                      ? "هنرمند سفارش تو به‌زودی انتخاب می‌شه و در طول ساخت اثر همراهت خواهد بود."
                      : "An artist for your order will be chosen soon and will stay with you through the making."}
                  </p>
                )}
              </section>
              <section className={styles.block}>
                <h3>{fa ? "آخرین خبر" : "Latest update"}</h3>
                <p>
                  {latestProgress &&
                  (!latest || latestProgress.createdAt >= latest.createdAt)
                    ? latestProgress.description
                    : latest
                      ? copy(latest.body, locale)
                      : fa
                        ? "هنوز خبر تازه‌ای ثبت نشده."
                        : "No update yet."}
                </p>
              </section>
              {showEstimate ? (
                <section className={styles.block}>
                  <h3>{fa ? "زمان آماده شدن" : "Estimated completion"}</h3>
                  <p>
                    {windowLabel ??
                      (view.index >= 5
                        ? formatWhen(commission.estimatedCompletion, locale)
                        : fa
                          ? "هنوز زمانی توافق نشده."
                          : "No agreed date yet.")}
                  </p>
                </section>
              ) : null}
              {money ? (
                <section className={styles.block}>
                  <h3>{fa ? "حساب" : "Account"}</h3>
                  <dl className={styles.money}>
                    <div>
                      <dt>{fa ? "مبلغ توافق‌شده" : "Accepted total"}</dt>
                      <dd>{formatToman(money.totalToman, locale)}</dd>
                    </div>
                    <div>
                      <dt>{fa ? "پرداخت تأییدشده" : "Verified"}</dt>
                      <dd>
                        {formatToman(
                          money.verifiedDepositToman +
                            money.verifiedBalanceToman,
                          locale,
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>{fa ? "مانده" : "Outstanding"}</dt>
                      <dd>{formatToman(money.outstandingToman, locale)}</dd>
                    </div>
                  </dl>
                  {money.refundedToman > 0 ? (
                    <p>
                      {fa ? "بازپرداخت" : "Refunds"}:{" "}
                      {formatToman(money.refundedToman, locale)}
                    </p>
                  ) : null}
                </section>
              ) : null}
            </div>

            <div
              id="commission-panel-journey"
              className={styles.panel}
              role="tabpanel"
              aria-labelledby="tab-journey"
              hidden={tab !== "journey"}
            >
              <CommissionJourneyTimeline commission={commission} />
              {demo || !seen.journey ? null : (
                <CommissionProductionPanel
                  commissionId={commission.id}
                  role="customer"
                  embeddedJourney
                />
              )}
            </div>

            <div
              id="commission-panel-conversation"
              className={styles.panel}
              role="tabpanel"
              aria-labelledby="tab-conversation"
              hidden={tab !== "conversation"}
            >
              {artistState.assigned && artistState.name ? (
                <p className={styles.quiet}>{artistState.name}</p>
              ) : null}
              {seen.conversation ? (
                <CustomerMakingSidebar
                  commission={commission}
                  readOnly={demo}
                  messagesOnly
                />
              ) : null}
            </div>

            <div
              id="commission-panel-agreement"
              className={styles.panel}
              role="tabpanel"
              aria-labelledby="tab-agreement"
              hidden={tab !== "agreement"}
            >
              {demo || !seen.agreement ? null : (
                <CommissionNegotiationPanel commission={commission} />
              )}
              {demo || !commission.lifecycle || !seen.agreement ? null : (
                <CommissionPaymentPanel
                  commission={commission}
                  reconciliationNoticeVisible={financialNotices.includes(
                    reconciliationNotice,
                  )}
                  onRefresh={async () => {
                    await refreshCommission(id);
                    setRemote(await fetchCommission(id));
                  }}
                />
              )}
              {view.index < 4 ? (
                <p className={styles.quiet}>
                  {fa
                    ? "پرداخت بعد از توافق نهایی باز می‌شود."
                    : "Payment opens after the agreement."}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </section>,
  );
}

function StatusCard({
  locale,
  index,
  label,
  heading,
  description,
  action,
  waiting,
  waitingCopy,
  onAction,
}: {
  locale: "fa" | "en";
  index: number;
  label: string;
  heading: string;
  description: string;
  action: string | null;
  waiting: boolean;
  waitingCopy: string;
  onAction?: () => void;
}) {
  return (
    <section
      className={styles.status}
      data-testid="commission-status"
      data-milestone={index}
    >
      <span className={styles.statusMark} aria-hidden="true">
        <StudioIcon name="check" size={22} />
      </span>
      <span className={styles.statusArt} aria-hidden="true">
        <StudioIcon name="leaf" size={42} />
      </span>
      <div className={styles.statusCopy}>
        <h2>{heading}</h2>
        <p>{description}</p>
        {action && onAction ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className={styles.action}
            onClick={onAction}
          >
            {action}
          </Button>
        ) : waiting ? (
          <p>{waitingCopy}</p>
        ) : null}
      </div>
      <span className={styles.statusDivider} aria-hidden="true" />
      <div className={styles.statusStage}>
        <p className={styles.kicker}>
          {locale === "fa" ? `مرحله ${index} از ۸` : `Stage ${index} of 8`}
          {" · "}
          {label}
        </p>
        <ol className={styles.meter} aria-hidden="true">
          {Array.from({ length: 8 }, (_, item) => (
            <li
              key={item}
              data-state={
                item + 1 < index
                  ? "done"
                  : item + 1 === index
                    ? "current"
                    : "upcoming"
              }
            />
          ))}
        </ol>
      </div>
    </section>
  );
}

function noticeCopy(
  notices: ReturnType<typeof presentCustomerCommission>["notices"],
  locale: "fa" | "en",
) {
  const labels: Partial<
    Record<(typeof notices)[number], { fa: string; en: string }>
  > = {
    waiting_receipt_review: {
      fa: "رسید در حال بررسی است و هنوز پرداخت تأییدشده حساب نمی‌شود.",
      en: "A receipt is in review and is not counted as verified.",
    },
    waiting_verified_payment: {
      fa: "پرداخت این مرحله هنوز تأیید نشده است.",
      en: "Payment for this stage is not verified yet.",
    },
    production_paused: {
      fa: "ساخت موقتاً متوقف شده است.",
      en: "Making is paused.",
    },
    production_delayed: {
      fa: "زمان‌بندی ساخت تغییر کرده است.",
      en: "The making schedule has changed.",
    },
    dispute: {
      fa: "یک مورد باز روی همین مرحله ثبت شده است.",
      en: "An open case is attached to this stage.",
    },
    reconciliation: {
      fa: "وضعیت بانک و سامانه در حال تطبیق است. دوباره پرداخت نکنید.",
      en: "The bank and the ledger are being matched. Do not pay again.",
    },
    refund_pending: {
      fa: "بازپرداخت در حال بررسی است.",
      en: "A refund is pending.",
    },
    refund_completed: {
      fa: "بازپرداخت ثبت شده است.",
      en: "The refund is recorded.",
    },
    declined: {
      fa: "این درخواست ادامه پیدا نکرد.",
      en: "This request did not continue.",
    },
    cancelled: {
      fa: "این سفارش لغو شده است.",
      en: "This order was cancelled.",
    },
  };
  return notices.flatMap((item) => {
    const label = labels[item];
    return label ? [label[locale]] : [];
  });
}

function completionLabel(
  value: { fa: string; en: string } | undefined,
  locale: "fa" | "en",
) {
  if (!value) return null;
  const text = value[locale]?.trim();
  return text || null;
}

function formatToman(amount: number, locale: "fa" | "en") {
  return `${new Intl.NumberFormat(locale === "fa" ? "fa-IR" : "en-US").format(amount)} ${locale === "fa" ? "تومان" : "toman"}`;
}
