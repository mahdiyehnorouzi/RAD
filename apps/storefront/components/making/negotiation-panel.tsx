"use client";

import "./negotiation-panel.css";
import { useRef, useState, type FormEvent } from "react";
import { useCommerce } from "@/components/commerce";
import { useLocale } from "@/components/i18n";
import { executeCommissionNegotiation } from "@/lib/api/commissions";
import type { MakingCommission } from "@/components/making/type";
import type { CommissionNegotiationCommand } from "@rad/types";
import { useMaking } from "@/hooks/use-making-workspace";
import { TextArea } from "@rad/ui";

export function CommissionNegotiationPanel({
  commission,
}: {
  commission: MakingCommission;
}) {
  const { user } = useCommerce();
  const { refreshCommission } = useMaking();
  const { locale } = useLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const retryOperation = useRef<string | null>(null);
  const artist = user?.role === "artist";
  const currentSpec = commission.specifications?.at(-1);
  const currentQuote = commission.quotes?.at(-1);
  const fa = locale === "fa";
  const formatQuoteAmount = (rial: number) =>
    fa
      ? `${(rial / 10).toLocaleString("fa-IR", { maximumFractionDigits: 1 })} تومان`
      : `${rial.toLocaleString("en")} IRR`;
  const combinedPendingQuote =
    currentSpec?.status === "submitted" &&
    currentQuote?.status === "pending" &&
    currentQuote.specificationRevision === currentSpec.revision &&
    currentQuote.validUntil > Date.now();

  async function send(command: CommissionNegotiationCommand) {
    if (busy) return;
    setBusy(true);
    setError("");
    setSuccess("");
    const operationId = retryOperation.current ?? crypto.randomUUID();
    retryOperation.current = operationId;
    try {
      await executeCommissionNegotiation(commission.id, {
        operationId,
        expectedRevision: commission.lifecycle?.revision ?? 0,
        command,
      });
      await refreshCommission(commission.id);
      retryOperation.current = null;
      setSuccess(fa ? "تغییر با موفقیت ثبت شد." : "Your update was saved.");
    } catch (reason) {
      setError(
        (reason as Error).message ||
          (fa
            ? "ثبت تغییر ناموفق بود. دوباره تلاش کنید."
            : "Could not save. Please retry."),
      );
    } finally {
      setBusy(false);
    }
  }

  function submitSpecification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      const fields = JSON.parse(
        String(data.get("specification") ?? "{}"),
      ) as Record<string, unknown>;
      void send({ type: "submit_specification", fields });
    } catch {
      setError(
        fa
          ? "مشخصات باید JSON معتبر باشد."
          : "Specification must be valid JSON.",
      );
    }
  }

  function submitQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fieldsText = String(data.get("specification") ?? "").trim();
    let specificationFields: Record<string, unknown> | undefined;
    if (fieldsText) {
      try {
        specificationFields = JSON.parse(fieldsText) as Record<string, unknown>;
      } catch {
        setError(
          fa
            ? "مشخصات باید JSON معتبر باشد."
            : "Specification must be valid JSON.",
        );
        return;
      }
    }
    const validUntil = Date.parse(String(data.get("validUntil") ?? ""));
    void send({
      type: "submit_quote",
      specificationRevision: specificationFields
        ? (commission.lifecycle?.specificationRevision ?? 0) + 1
        : (commission.lifecycle?.acceptedSpecificationRevision ?? 0),
      artworkAmount: Number(data.get("artworkAmount")),
      depositAmount: Number(data.get("depositAmount")),
      shippingAmount: String(data.get("shippingAmount") ?? "").trim()
        ? Number(data.get("shippingAmount"))
        : null,
      shippingTerms: String(data.get("shippingTerms") ?? "").trim() || null,
      productionDays: Number(data.get("productionDays")),
      deliveryWindow: String(data.get("deliveryWindow") ?? ""),
      validUntil,
      explanation: String(data.get("explanation") ?? "").trim() || undefined,
      specificationFields,
    });
  }

  async function decide(
    event: FormEvent<HTMLFormElement>,
    type: "decide_specification" | "decide_quote",
    revision: number,
  ) {
    event.preventDefault();
    const reason = String(
      new FormData(event.currentTarget).get("reason") ?? "",
    ).trim();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const decision =
      submitter instanceof HTMLButtonElement ? submitter.value : "accept";
    if (decision === "request_changes" && !reason) {
      setError(
        fa
          ? "برای درخواست اصلاح، دلیل را بنویسید."
          : "Please explain the requested changes.",
      );
      return;
    }
    await send({
      type,
      revision,
      decision: decision as "accept" | "request_changes",
      reason: reason || undefined,
    });
  }

  return (
    <section
      className="commission-negotiation"
      aria-labelledby="commission-negotiation-heading"
    >
      <header>
        <span className="eyebrow">
          {fa ? "گفت‌وگو و توافق" : "Conversation & agreement"}
        </span>
        <h2 id="commission-negotiation-heading">
          {fa ? "مشخصات و پیشنهاد" : "Specification and quote"}
        </h2>
      </header>
      {currentSpec ? (
        <article className="negotiation-card">
          <h3>
            {fa
              ? `مشخصات نسخه ${currentSpec.revision}`
              : `Specification v${currentSpec.revision}`}{" "}
            · {currentSpec.status}
          </h3>
          <pre dir="auto">{JSON.stringify(currentSpec.fields, null, 2)}</pre>
        </article>
      ) : (
        <p>
          {fa
            ? "مشخصاتی برای بررسی ثبت نشده است."
            : "No specification has been submitted yet."}
        </p>
      )}
      {!artist &&
      currentSpec?.status === "submitted" &&
      !combinedPendingQuote ? (
        <form
          className="negotiation-actions"
          onSubmit={(event) =>
            void decide(event, "decide_specification", currentSpec.revision)
          }
        >
          <label>
            {fa
              ? "اگر اصلاحی لازم است دلیل آن را بنویسید"
              : "Explain any requested changes"}
            <TextArea name="reason" />
          </label>
          <button disabled={busy} name="decision" value="accept">
            {fa ? "پذیرش مشخصات" : "Accept specification"}
          </button>
          <button disabled={busy} name="decision" value="request_changes">
            {fa ? "درخواست اصلاح" : "Request changes"}
          </button>
        </form>
      ) : null}
      {artist && commission.lifecycle?.phase === "review" ? (
        <form className="negotiation-form" onSubmit={submitSpecification}>
          <label>
            {fa ? "مشخصات ساخت (JSON)" : "Build specification (JSON)"}
            <TextArea
              name="specification"
              required
              defaultValue={JSON.stringify(
                {
                  category: commission.brief.category,
                  concept: commission.brief.concept,
                  dimensions: commission.brief.dimensions,
                  material: commission.brief.material,
                  colors: commission.brief.colors ?? [],
                  finish: commission.brief.finish ?? "",
                  pattern: commission.brief.pattern ?? "",
                  intendedUse: commission.brief.intendedUse,
                  quantity: 1,
                  specialRequirements: "",
                  limitations: "",
                },
                null,
                2,
              )}
            />
          </label>
          <button disabled={busy}>
            {fa ? "ارسال برای بررسی مشتری" : "Submit for customer review"}
          </button>
        </form>
      ) : null}

      {currentQuote ? (
        <article className="negotiation-card">
          <h3>
            {fa
              ? `پیشنهاد نسخه ${currentQuote.revision}`
              : `Quote v${currentQuote.revision}`}{" "}
            · {currentQuote.status}
          </h3>
          <dl>
            <div>
              <dt>{fa ? "قیمت اثر" : "Artwork"}</dt>
              <dd>{formatQuoteAmount(currentQuote.artworkAmount)}</dd>
            </div>
            <div>
              <dt>{fa ? "ارسال" : "Shipping"}</dt>
              <dd>
                {currentQuote.shippingAmount === null
                  ? currentQuote.shippingTerms
                  : formatQuoteAmount(currentQuote.shippingAmount)}
              </dd>
            </div>
            <div>
              <dt>{fa ? "مبلغ کل" : "Total"}</dt>
              <dd>{formatQuoteAmount(currentQuote.totalAmount)}</dd>
            </div>
            <div>
              <dt>{fa ? "بیعانه" : "Deposit"}</dt>
              <dd>{formatQuoteAmount(currentQuote.depositAmount)}</dd>
            </div>
            <div>
              <dt>{fa ? "مانده مبلغ" : "Remaining balance"}</dt>
              <dd>{formatQuoteAmount(currentQuote.balanceAmount)}</dd>
            </div>
            <div>
              <dt>{fa ? "مدت ساخت" : "Production time"}</dt>
              <dd>
                {currentQuote.productionDays} {fa ? "روز" : "days"}
              </dd>
            </div>
            <div>
              <dt>{fa ? "بازه تحویل" : "Delivery window"}</dt>
              <dd>{currentQuote.deliveryWindow}</dd>
            </div>
          </dl>
          <p>
            {fa ? "اعتبار تا" : "Valid until"}:{" "}
            {new Date(currentQuote.validUntil).toLocaleString(locale)}
          </p>
          {currentQuote.explanation ? <p>{currentQuote.explanation}</p> : null}
        </article>
      ) : (
        <p>
          {fa ? "هنوز پیشنهادی ثبت نشده است." : "No quote has been submitted."}
        </p>
      )}
      {!artist &&
      currentQuote?.status === "pending" &&
      currentQuote.validUntil > Date.now() ? (
        <form
          className="negotiation-actions"
          onSubmit={(event) =>
            void decide(event, "decide_quote", currentQuote.revision)
          }
        >
          {combinedPendingQuote ? (
            <p>
              {fa
                ? "با پذیرش توافق، مشخصات ساخت و پیشنهاد مالی با هم تأیید می‌شوند و امکان پرداخت پیش‌پرداخت فعال می‌شود."
                : "Accepting this agreement approves both the specification and quote and enables deposit payment."}
            </p>
          ) : null}
          <label>
            {fa
              ? "برای درخواست تغییر قیمت یا زمان، دلیل را بنویسید"
              : "Explain requested price or timing changes"}
            <TextArea name="reason" />
          </label>
          <button disabled={busy} name="decision" value="accept">
            {fa ? "پذیرش توافق" : "Accept agreement"}
          </button>
          <button disabled={busy} name="decision" value="request_changes">
            {fa ? "درخواست پیشنهاد تازه" : "Request revised quote"}
          </button>
        </form>
      ) : null}
      {artist &&
      ["review", "quote"].includes(commission.lifecycle?.phase ?? "") ? (
        <form className="negotiation-form" onSubmit={submitQuote}>
          <label>
            {fa
              ? "مشخصات جدید همراه پیشنهاد (اختیاری)"
              : "New specification with quote (optional)"}
            <TextArea
              name="specification"
              placeholder={
                fa
                  ? "خالی بگذارید تا از مشخصات تأییدشده استفاده شود"
                  : "Leave blank to use the accepted specification"
              }
            />
          </label>
          <label>
            {fa ? "قیمت اثر (ریال)" : "Artwork amount (IRR)"}
            <input name="artworkAmount" type="number" min="1" required />
          </label>
          <label>
            {fa ? "بیعانه (ریال)" : "Deposit (IRR)"}
            <input name="depositAmount" type="number" min="1" required />
          </label>
          <label>
            {fa
              ? "هزینه ارسال (ریال؛ خالی برای شرایط توافق‌شده)"
              : "Shipping (IRR; leave blank for agreed terms)"}
            <input name="shippingAmount" type="number" min="0" />
          </label>
          <label>
            {fa ? "شرایط ارسال" : "Shipping terms"}
            <input name="shippingTerms" />
          </label>
          <label>
            {fa ? "مدت ساخت (روز)" : "Production days"}
            <input name="productionDays" type="number" min="1" required />
          </label>
          <label>
            {fa ? "بازه تحویل" : "Delivery window"}
            <input name="deliveryWindow" required />
          </label>
          <label>
            {fa ? "اعتبار پیشنهاد تا" : "Quote valid until"}
            <input name="validUntil" type="datetime-local" required />
          </label>
          <label>
            {fa ? "توضیحات" : "Explanation"}
            <TextArea name="explanation" />
          </label>
          <button disabled={busy}>
            {fa ? "ارسال پیشنهاد" : "Submit quote"}
          </button>
        </form>
      ) : null}
      {commission.quotes?.length ? (
        <details className="negotiation-history">
          <summary>{fa ? "تاریخچه پیشنهادها" : "Quote history"}</summary>
          {commission.quotes.map((quote) => (
            <p key={quote.revision}>
              {fa ? "نسخه" : "Version"} {quote.revision} · {quote.status} ·{" "}
              {formatQuoteAmount(quote.totalAmount)}
            </p>
          ))}
        </details>
      ) : null}
      {success ? <p role="status">{success}</p> : null}
      {error ? (
        <p role="alert" className="negotiation-error">
          {error}
        </p>
      ) : null}
    </section>
  );
}
