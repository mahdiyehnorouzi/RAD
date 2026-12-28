"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { MakingCommission } from "@/components/making/type";
import { useLocale } from "@/components/i18n";
import {
  fetchCommissionPaymentSummary,
  fetchCommissionPaymentInstructions,
  requestCommissionSettlement,
  startCommissionPayment,
  submitCommissionPaymentEvidence,
  uploadCommissionAttachment,
  type CommissionPaymentSummary,
} from "@/lib/api/commissions";

const toman = new Intl.NumberFormat("fa-IR");

export function CommissionPaymentPanel({
  commission,
  onRefresh,
  reconciliationNoticeVisible = false,
}: {
  commission: MakingCommission;
  reconciliationNoticeVisible?: boolean;
  onRefresh: () => Promise<void>;
}) {
  const { locale } = useLocale();
  const lifecycle = commission.lifecycle;
  const [summary, setSummary] = useState<CommissionPaymentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [method, setMethod] = useState<"zarinpal" | "card_to_card">("zarinpal");
  const [attemptId, setAttemptId] = useState("");
  const [paymentAmount, setPaymentAmount] = useState<number | null>(null);
  const [instructions, setInstructions] =
    useState<
      Awaited<ReturnType<typeof startCommissionPayment>>["instructions"]
    >();
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [submittedAmount, setSubmittedAmount] = useState("");
  const [bankReference, setBankReference] = useState("");
  const [transferDate, setTransferDate] = useState("");
  const [returnState, setReturnState] = useState("");

  const amount = (value: number) => `${toman.format(value)} تومان`;
  const statusText = (status: string) => {
    if (locale === "en")
      return (
        (
          {
            pending_review: "Under review",
            verified: "Verified",
            rejected: "Rejected",
            awaiting_gateway: "Waiting for gateway",
            verification_pending: "Verification pending",
            requires_reconciliation: "Needs finance review",
          } as Record<string, string>
        )[status] ?? status
      );
    return (
      (
        {
          pending_review: "در انتظار بررسی",
          verified: "پرداخت تأییدشده",
          rejected: "ردشده",
          awaiting_gateway: "در انتظار درگاه",
          verification_pending: "تأیید پرداخت در حال پیگیری",
          requires_reconciliation: "نیازمند تطبیق مالی",
        } as Record<string, string>
      )[status] ?? status
    );
  };

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      setSummary(await fetchCommissionPaymentSummary(commission.id));
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : locale === "fa"
            ? "دریافت وضعیت پرداخت ناموفق بود."
            : "Could not load payment status.",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!lifecycle?.acceptedQuoteRevision) return;
    void refresh();
  }, [commission.id, lifecycle?.revision, lifecycle?.phase]);

  useEffect(() => {
    const state = new URLSearchParams(window.location.search).get("payment");
    if (!state) return;
    setReturnState(state);
    const copy =
      state === "verified"
        ? locale === "fa"
          ? "پرداخت پس از تأیید سرور ثبت شد."
          : "Payment was verified by the server."
        : state === "verification_pending" ||
            state === "requires_reconciliation"
          ? locale === "fa"
            ? "وضعیت پرداخت هنوز قطعی نیست؛ تا بررسی سرور دوباره پرداخت نکنید."
            : "Payment is not confirmed yet. Do not retry until server review completes."
          : locale === "fa"
            ? "پرداخت تأیید نشد. وضعیت سفارش را بررسی کنید."
            : "Payment was not confirmed. Check the order status.";
    setNotice(copy);
    void refresh();
  }, [locale]);

  const previewUrl = useMemo(
    () =>
      receiptFile && receiptFile.type.startsWith("image/")
        ? URL.createObjectURL(receiptFile)
        : "",
    [receiptFile],
  );
  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  if (!lifecycle?.acceptedQuoteRevision) return null;
  const activePayment = ["deposit", "balance"].includes(lifecycle.phase);
  const paymentBlocked =
    lifecycle.blocked ||
    lifecycle.reconciliation.length > 0 ||
    Boolean(summary?.financial?.requiresReconciliation);
  const kind = lifecycle.phase === "balance" ? "balance" : "deposit";
  const paymentStatus =
    kind === "deposit" ? lifecycle.depositStatus : lifecycle.balanceStatus;
  const canStart =
    activePayment &&
    !paymentBlocked &&
    (paymentStatus === "pending" || paymentStatus === "rejected");
  const isBalance = kind === "balance";
  const onlineEnabled = summary?.onlinePaymentEnabled === true;
  const cardAttempt = summary?.attempts.find(
    (attempt) =>
      attempt.kind === kind &&
      attempt.method === "card_to_card" &&
      attempt.status === "created",
  );
  const paymentMethod = onlineEnabled && !cardAttempt ? method : "card_to_card";

  async function beginSettlement() {
    if (!lifecycle || !activePayment || paymentBlocked) return;
    setSaving(true);
    setError("");
    try {
      await requestCommissionSettlement(commission.id, {
        operationId: crypto.randomUUID(),
        expectedRevision: lifecycle.revision,
      });
      await refresh();
      await onRefresh();
      setNotice(
        locale === "fa"
          ? onlineEnabled
            ? "درخواست تسویه ثبت شد؛ حالا روش پرداخت را انتخاب کنید."
            : "درخواست تسویه ثبت شد؛ اطلاعات کارت را مشاهده کنید."
          : onlineEnabled
            ? "Settlement requested. Choose a payment method."
            : "Settlement requested. View the transfer details.",
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : locale === "fa"
            ? "ثبت درخواست تسویه ناموفق بود."
            : "Settlement request failed.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function beginPayment() {
    if (!lifecycle || !canStart || !summary || loading) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      if (cardAttempt) {
        const details = await fetchCommissionPaymentInstructions(commission.id);
        setAttemptId(cardAttempt.id);
        setPaymentAmount(cardAttempt.amountToman);
        setInstructions(details);
        return;
      }
      const result = await startCommissionPayment(commission.id, {
        operationId: crypto.randomUUID(),
        expectedRevision: lifecycle.revision,
        kind,
        method: paymentMethod,
      });
      setPaymentAmount(result.amountToman);
      if (result.redirectUrl) {
        window.location.assign(result.redirectUrl);
        return;
      }
      setAttemptId(result.attemptId);
      setInstructions(result.instructions);
      setNotice(
        result.message ??
          (locale === "fa"
            ? "درخواست پرداخت ثبت شد."
            : "Payment request saved."),
      );
      await refresh();
    } catch (caught) {
      await refresh();
      setError(
        caught instanceof Error
          ? caught.message
          : locale === "fa"
            ? "شروع پرداخت ناموفق بود."
            : "Could not start payment.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function submitReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !lifecycle ||
      !activePayment ||
      paymentBlocked ||
      !receiptFile ||
      !attemptId ||
      !paymentAmount
    )
      return;
    setSaving(true);
    setError("");
    setNotice("");
    setUploadProgress(0);
    try {
      const receiptAttachmentId = await uploadCommissionAttachment(
        commission.id,
        receiptFile,
        setUploadProgress,
        undefined,
        "payment_receipt",
      );
      await submitCommissionPaymentEvidence(commission.id, {
        operationId: crypto.randomUUID(),
        expectedRevision: lifecycle.revision,
        kind,
        paymentAttemptId: attemptId,
        submittedAmountToman: Number(submittedAmount),
        bankReference: bankReference.trim(),
        transferDate,
        receiptAttachmentId,
      });
      setReceiptFile(null);
      setSubmittedAmount("");
      setBankReference("");
      setTransferDate("");
      setAttemptId("");
      setInstructions(undefined);
      setNotice(
        locale === "fa"
          ? "رسید ارسال شد؛ تا تأیید مالی، پرداخت قطعی نیست."
          : "Receipt submitted. The payment is not verified until Finance approves it.",
      );
      await Promise.all([refresh(), onRefresh()]);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : locale === "fa"
            ? "ارسال رسید ناموفق بود."
            : "Could not submit receipt.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="commission-payment-panel"
      aria-labelledby="commission-payment-title"
    >
      <header>
        <div>
          <span className="eyebrow">
            {locale === "fa" ? "پرداخت سفارش" : "Commission payments"}
          </span>
          <h2 id="commission-payment-title">
            {!activePayment
              ? locale === "fa"
                ? "سوابق پرداخت"
                : "Payment history"
              : isBalance
                ? locale === "fa"
                  ? "تسویه نهایی"
                  : "Final settlement"
                : locale === "fa"
                  ? "پیش‌پرداخت"
                  : "Deposit"}
          </h2>
        </div>
        {activePayment ? (
          <span className={`commission-payment-status ${paymentStatus}`}>
            {statusText(paymentStatus)}
          </span>
        ) : null}
      </header>
      {loading ? (
        <p role="status">
          {locale === "fa"
            ? "در حال دریافت وضعیت مالی…"
            : "Loading payment status…"}
        </p>
      ) : null}
      {error ? (
        <div role="alert" className="commission-payment-error">
          {error}
          <button type="button" onClick={() => void refresh()}>
            {locale === "fa" ? "تلاش دوباره" : "Retry"}
          </button>
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="commission-payment-notice">
          {notice}
        </p>
      ) : null}
      {summary?.financial ? (
        <dl className="commission-payment-breakdown">
          <div>
            <dt>{locale === "fa" ? "مبلغ توافق‌شده" : "Agreed total"}</dt>
            <dd>{amount(summary.financial.totalToman)}</dd>
          </div>
          <div>
            <dt>{locale === "fa" ? "بیعانه تأییدشده" : "Verified deposit"}</dt>
            <dd>{amount(summary.financial.verifiedDepositToman)}</dd>
          </div>
          <div>
            <dt>
              {locale === "fa" ? "پرداخت‌های دیگر" : "Other verified payments"}
            </dt>
            <dd>{amount(summary.financial.verifiedBalanceToman)}</dd>
          </div>
          <div>
            <dt>{locale === "fa" ? "بازپرداخت" : "Refunds"}</dt>
            <dd>{amount(summary.financial.refundedToman)}</dd>
          </div>
          <div className="outstanding">
            <dt>
              {locale === "fa" ? "مانده قابل پرداخت" : "Remaining balance"}
            </dt>
            <dd>{amount(summary.financial.outstandingToman)}</dd>
          </div>
        </dl>
      ) : null}
      {activePayment &&
      !paymentBlocked &&
      isBalance &&
      summary?.financial &&
      !summary.settlementRequested &&
      summary.financial.depositSettled ? (
        <button
          type="button"
          className="button"
          disabled={saving}
          onClick={() => void beginSettlement()}
        >
          {locale === "fa" ? "درخواست تسویه" : "Request settlement"}
        </button>
      ) : null}
      {canStart &&
      summary?.financial &&
      (!isBalance || summary.settlementRequested) &&
      !(instructions && attemptId) ? (
        <div className="commission-payment-start">
          {onlineEnabled && !cardAttempt ? (
            <fieldset disabled={saving || loading}>
              <legend>
                {locale === "fa" ? "روش پرداخت" : "Payment method"}
              </legend>
              <label>
                <input
                  type="radio"
                  name={`pay-${commission.id}`}
                  checked={paymentMethod === "zarinpal"}
                  onChange={() => setMethod("zarinpal")}
                />
                {locale === "fa" ? "پرداخت آنلاین با درگاه" : "Online gateway"}
              </label>
              <label>
                <input
                  type="radio"
                  name={`pay-${commission.id}`}
                  checked={paymentMethod === "card_to_card"}
                  onChange={() => setMethod("card_to_card")}
                />
                {locale === "fa"
                  ? "کارت به کارت و ارسال رسید"
                  : "Card transfer and receipt"}
              </label>
            </fieldset>
          ) : (
            <p>
              {locale === "fa"
                ? "کارت به کارت و ارسال رسید"
                : "Card transfer and receipt"}
            </p>
          )}
          <button
            type="button"
            className="button"
            disabled={saving || loading}
            onClick={() => void beginPayment()}
          >
            {saving
              ? locale === "fa"
                ? "در حال ثبت…"
                : "Working…"
              : paymentMethod === "zarinpal"
                ? locale === "fa"
                  ? "پرداخت امن"
                  : "Pay online"
                : locale === "fa"
                  ? "نمایش اطلاعات کارت"
                  : "Show transfer details"}
          </button>
        </div>
      ) : null}
      {activePayment && !paymentBlocked && instructions && attemptId ? (
        <div className="commission-payment-instructions">
          <h3>
            {locale === "fa"
              ? "انتقال وجه به کارت رَد آبجکت"
              : "Transfer to RAD OBJECT"}
          </h3>
          <p>
            <b>{locale === "fa" ? "شماره کارت" : "Card number"}</b>{" "}
            <span dir="ltr">{instructions.cardNumber}</span>
          </p>
          <p>
            <b>{locale === "fa" ? "به نام" : "Account holder"}</b>{" "}
            {instructions.accountHolder}
            {instructions.bankName ? ` · ${instructions.bankName}` : ""}
          </p>
          <p>
            <b>{locale === "fa" ? "مبلغ دقیق" : "Exact amount"}</b>{" "}
            {amount(paymentAmount ?? 0)}
          </p>
          <p>
            {locale === "fa"
              ? instructions.instructions.fa
              : instructions.instructions.en}
          </p>
          <form onSubmit={submitReceipt}>
            <label>
              {locale === "fa"
                ? "مبلغ انتقال‌یافته (تومان)"
                : "Transferred amount (toman)"}
              <input
                type="number"
                min="1"
                step="1"
                required
                value={submittedAmount}
                onChange={(event) => setSubmittedAmount(event.target.value)}
              />
            </label>
            <label>
              {locale === "fa"
                ? "شناسه پیگیری بانکی"
                : "Bank tracking reference"}
              <input
                required
                minLength={4}
                maxLength={80}
                value={bankReference}
                onChange={(event) => setBankReference(event.target.value)}
              />
            </label>
            <label>
              {locale === "fa" ? "تاریخ انتقال" : "Transfer date"}
              <input
                type="date"
                required
                value={transferDate}
                onChange={(event) => setTransferDate(event.target.value)}
              />
            </label>
            <label>
              {locale === "fa" ? "تصویر یا PDF رسید" : "Receipt image or PDF"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                required
                onChange={(event) =>
                  setReceiptFile(event.target.files?.[0] ?? null)
                }
              />
            </label>
            {previewUrl ? (
              <img
                className="commission-payment-preview"
                src={previewUrl}
                alt={locale === "fa" ? "پیش‌نمایش رسید" : "Receipt preview"}
              />
            ) : null}
            {receiptFile && !previewUrl ? <p>{receiptFile.name}</p> : null}
            {saving && uploadProgress ? (
              <p role="status">
                {locale === "fa"
                  ? `بارگذاری ${uploadProgress}٪`
                  : `Uploading ${uploadProgress}%`}
              </p>
            ) : null}
            <button
              type="submit"
              className="button"
              disabled={saving || !receiptFile}
            >
              {locale === "fa"
                ? "ارسال برای بررسی مالی"
                : "Submit for finance review"}
            </button>
          </form>
        </div>
      ) : null}
      {summary?.attempts.length ? (
        <section
          className="commission-payment-receipts"
          aria-label={locale === "fa" ? "سوابق پرداخت" : "Payment history"}
        >
          <h3>{locale === "fa" ? "سوابق پرداخت" : "Payment history"}</h3>
          {summary.attempts.map((attempt) => (
            <article key={attempt.id}>
              <span>
                {attempt.kind === "deposit"
                  ? locale === "fa"
                    ? "پیش‌پرداخت"
                    : "Deposit"
                  : locale === "fa"
                    ? "تسویه"
                    : "Settlement"}
              </span>
              <b>{amount(attempt.amountToman)}</b>
              <span>{statusText(attempt.status)}</span>
              <time dateTime={attempt.createdAt}>
                {new Date(attempt.createdAt).toLocaleDateString(
                  locale === "fa" ? "fa-IR" : "en-US",
                )}
              </time>
            </article>
          ))}
        </section>
      ) : null}
      {summary?.refunds.length ? (
        <section
          className="commission-payment-receipts"
          aria-label={locale === "fa" ? "وضعیت بازپرداخت" : "Refund status"}
        >
          <h3>{locale === "fa" ? "وضعیت بازپرداخت" : "Refund status"}</h3>
          {summary.refunds.map((refund) => (
            <article key={refund.id}>
              <b>{amount(refund.amountToman)}</b>
              <span>
                {refund.status === "completed"
                  ? locale === "fa"
                    ? "بازپرداخت با مدرک ثبت شد"
                    : "Refund recorded with evidence"
                  : refund.status === "rejected"
                    ? locale === "fa"
                      ? "درخواست بازپرداخت رد شد"
                      : "Refund request rejected"
                    : locale === "fa"
                      ? "درخواست بازپرداخت ثبت شده و هنوز انجام نشده"
                      : "Refund requested and not yet completed"}
              </span>
              <p>{refund.reason}</p>
              {refund.reviewReason ? <p>{refund.reviewReason}</p> : null}
            </article>
          ))}
        </section>
      ) : null}
      {summary?.receipts.length ? (
        <section
          className="commission-payment-receipts"
          aria-label={locale === "fa" ? "رسیدهای ارسالی" : "Submitted receipts"}
        >
          <h3>{locale === "fa" ? "رسیدهای ارسالی" : "Submitted receipts"}</h3>
          {summary.receipts.map((receipt) => (
            <article key={receipt.id}>
              <span>
                {receipt.kind === "deposit"
                  ? locale === "fa"
                    ? "پیش‌پرداخت"
                    : "Deposit"
                  : locale === "fa"
                    ? "تسویه"
                    : "Settlement"}
              </span>
              <b>{amount(receipt.amountToman)}</b>
              <span>{statusText(receipt.status)}</span>
              {receipt.rejectionReason ? (
                <p>
                  {locale === "fa"
                    ? receipt.rejectionReason.fa
                    : receipt.rejectionReason.en}
                </p>
              ) : null}
              {receipt.receipt ? (
                <a href={receipt.receipt} target="_blank" rel="noreferrer">
                  {locale === "fa"
                    ? "مشاهده رسید خصوصی"
                    : "View private receipt"}
                </a>
              ) : null}
            </article>
          ))}
        </section>
      ) : null}
      {returnState === "requires_reconciliation" &&
      !reconciliationNoticeVisible ? (
        <p role="alert">
          {locale === "fa"
            ? "وضعیت بانک و سامانه در حال تطبیق است. دوباره پرداخت نکنید."
            : "The bank result is being reconciled. Do not pay again."}
        </p>
      ) : null}
    </section>
  );
}
