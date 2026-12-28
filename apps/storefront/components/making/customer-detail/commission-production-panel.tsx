"use client";

import { useCallback, useEffect, useState } from "react";
import type { CommissionProductionView } from "@rad/types";
import { useLocale } from "@/components/i18n";
import { api } from "@/lib/api/client";
import { uploadCommissionAttachment } from "@/lib/api/commissions";
import { fetchAddresses } from "@/lib/api/addresses";
import { requestCommissionSettlement } from "@/lib/api/commissions";
import "./commission-production-panel.css";

const copy = {
  fa: {
    title: "ساخت، رونمایی و ارسال",
    loading: "در حال خواندن وضعیت تولید…",
    retry: "تلاش دوباره",
    empty: "تولید این سفارش هنوز شروع نشده است.",
    milestone: "سهم مرحله‌های تنظیم‌شده",
    current: "مرحله فعلی",
    upcoming: "بعدی",
    done: "انجام‌شده",
    photos: "تصویرهای واقعی",
    original: "تاریخ توافق‌شده",
    revised: "تاریخ بازنگری‌شده",
    balance: "مانده",
    settled: "تسویه شده",
    address: "نشانی تأییدشده محموله",
    tracking: "رهگیری",
    noTracking: "این روش ارسال شماره رهگیری ندارد.",
    carrierNote: "وضعیت زنده شرکت حمل نمایش داده نمی‌شود.",
  },
  en: {
    title: "Production, reveal, and delivery",
    loading: "Loading production status…",
    retry: "Try again",
    empty: "Production has not started.",
    milestone: "Configured milestone share",
    current: "Current",
    upcoming: "Upcoming",
    done: "Completed",
    photos: "Photographs",
    original: "Agreed date",
    revised: "Revised date",
    balance: "Remaining",
    settled: "Settled",
    address: "Confirmed shipment address",
    tracking: "Tracking",
    noTracking: "This delivery method has no tracking number.",
    carrierNote: "This is not live carrier tracking.",
  },
} as const;

export function CommissionProductionPanel({
  commissionId,
  role,
  embeddedJourney = false,
}: {
  commissionId: string;
  role: "customer" | "artist";
  /** Hides duplicate journey chrome when nested under the Journey tab (RAD-230). */
  embeddedJourney?: boolean;
}) {
  const { locale } = useLocale();
  const t = copy[locale];
  const [view, setView] = useState<CommissionProductionView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [addresses, setAddresses] = useState<
    Array<{ id: string; recipientName: string; address: string }>
  >([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setView(
        await api<CommissionProductionView>(
          `/commissions/${commissionId}/production`,
          { cache: "no-store" },
        ),
      );
    } catch (reason) {
      setView(null);
      setError(reason instanceof Error ? reason.message : t.retry);
    } finally {
      setLoading(false);
    }
  }, [commissionId, t.retry]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!view?.actions.includes("confirm_address")) return;
    void fetchAddresses()
      .then((list) => setAddresses(list.addresses ?? []))
      .catch(() => setAddresses([]));
  }, [view?.actions]);

  async function run(
    type: CommissionProductionView["actions"][number],
    data: Record<string, unknown> = {},
    file?: File | null,
    purpose: "production_media" | "dispute_evidence" = "production_media",
  ) {
    if (!view || saving) return;
    setSaving(true);
    setError("");
    try {
      const attachmentIds = file
        ? [
            await uploadCommissionAttachment(
              commissionId,
              file,
              () => undefined,
              undefined,
              purpose,
            ),
          ]
        : [];
      await api(`/commissions/${commissionId}/production`, {
        method: "POST",
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          expectedRevision: view.revision,
          type,
          data: { ...data, ...(attachmentIds.length ? { attachmentIds } : {}) },
        }),
      });
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t.retry);
    } finally {
      setSaving(false);
    }
  }

  if (loading && !view) {
    return (
      <section
        className="production-panel"
        data-testid="production-panel"
        aria-busy="true"
      >
        <p>{t.loading}</p>
      </section>
    );
  }

  return (
    <section className="production-panel" data-testid="production-panel">
      {embeddedJourney ? null : (
        <header>
          <h2>{t.title}</h2>
          {view ? (
            <p data-testid="production-status">
              {view.operationalStatus} · {view.phase}
            </p>
          ) : null}
        </header>
      )}
      {error ? (
        <p
          className="production-error"
          role="alert"
          data-testid="production-error"
        >
          {error}{" "}
          <button type="button" onClick={() => void load()}>
            {t.retry}
          </button>
        </p>
      ) : null}
      {!view ? <p>{t.empty}</p> : null}
      {view ? (
        <>
          {view.outstandingCustomerActions.length ? (
            <p data-testid="production-customer-action">
              {view.outstandingCustomerActions.join(" · ")}
            </p>
          ) : null}
          {embeddedJourney ? null : (
            <>
              <p data-testid="production-milestone">
                {t.milestone}: {view.milestone.completed}/{view.milestone.total}{" "}
                ({view.milestone.share}%)
              </p>
              <ol
                className="production-stages"
                data-testid="production-timeline"
              >
                {view.stages.map((stage) => (
                  <li
                    key={stage.id}
                    data-state={stage.state}
                    data-testid="production-stage"
                  >
                    <span>
                      {stage.state === "completed"
                        ? t.done
                        : stage.state === "current"
                          ? t.current
                          : t.upcoming}
                    </span>
                    {locale === "fa" ? stage.label.fa : stage.label.en}
                  </li>
                ))}
              </ol>
            </>
          )}
          <p>
            {t.original}:{" "}
            {formatDate(view.originalEstimatedCompletionAt, locale)} ·{" "}
            {t.revised}: {formatDate(view.estimatedCompletionAt, locale)}
          </p>
          {view.totalToman != null ? (
            <p>
              {view.totalToman.toLocaleString(
                locale === "fa" ? "fa-IR" : "en-US",
              )}{" "}
              · {t.balance}{" "}
              {(view.outstandingToman ?? 0).toLocaleString(
                locale === "fa" ? "fa-IR" : "en-US",
              )}{" "}
              ·{" "}
              {view.fullySettled
                ? t.settled
                : view.shippingAllowed
                  ? t.settled
                  : ""}
            </p>
          ) : null}
          {view.scheduleRevisions.map((item) => (
            <p key={item.id} data-testid="schedule-revision">
              {item.reason} — {item.explanation}
            </p>
          ))}
          {view.amendments.map((item) => (
            <p key={item.id} data-testid="amendment-record">
              {item.summary} {item.status}
            </p>
          ))}
          {view.cases.length ? (
            <ul data-testid="production-cases">
              {view.cases.map((item) => (
                <li key={item.id}>
                  <p>{item.reason}</p>
                  <p>{item.description}</p>
                  {item.resolution ? <p>{item.resolution}</p> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {view.feedback ? (
            <p data-testid="customer-feedback">{view.feedback.comment}</p>
          ) : null}
          <div className="production-updates">
            {view.updates.map((update) => (
              <article key={update.id}>
                <p>{update.description}</p>
                {update.attachmentUrls.length ? (
                  <div data-testid="production-photos">
                    {update.attachmentUrls.map((src) => (
                      // Real progress photographs are private commission attachments.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={src} src={src} alt={t.photos} />
                    ))}
                  </div>
                ) : null}
              </article>
            ))}
          </div>
          {view.reveals.map((reveal) => (
            <article key={reveal.id} data-testid="artwork-reveal">
              <p>{reveal.description}</p>
              {reveal.attachmentUrls.map((src) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={src} src={src} alt={reveal.description} />
              ))}
            </article>
          ))}
          {view.address ? (
            <p data-testid="shipment-address">
              {t.address}: {view.address.recipientName} —{" "}
              {view.address.provinceLabel}، {view.address.cityLabel}،{" "}
              {view.address.address}
            </p>
          ) : null}
          {view.shipment.dispatchedAt ? (
            <p data-testid="shipment-tracking">
              {t.tracking}: {view.shipment.carrierName || "—"}{" "}
              {view.shipment.trackingNumber || t.noTracking}{" "}
              {view.shipment.trackingUrl ? (
                <a href={view.shipment.trackingUrl}>
                  {view.shipment.trackingUrl}
                </a>
              ) : null}
              <span>{t.carrierNote}</span>
            </p>
          ) : null}
          <div className="production-actions">
            {role === "artist" && view.actions.includes("start_production") ? (
              <button
                type="button"
                disabled={saving}
                data-testid="production-start"
                onClick={() => void run("start_production")}
              >
                {locale === "fa" ? "شروع تولید" : "Start production"}
              </button>
            ) : null}
            {role === "artist" &&
            view.actions.includes("record_progress") &&
            view.stages.find((stage) => stage.state === "current") ? (
              <ProgressForm
                locale={locale}
                disabled={saving}
                stageId={
                  view.stages.find((stage) => stage.state === "current")!.id
                }
                onSubmit={(data, file) =>
                  void run("record_progress", data, file)
                }
              />
            ) : null}
            {role === "artist" && view.actions.includes("report_delay") ? (
              <DelayForm
                locale={locale}
                disabled={saving}
                onSubmit={(data) => void run("report_delay", data)}
              />
            ) : null}
            {role === "artist" && view.actions.includes("propose_amendment") ? (
              <AmendmentForm
                locale={locale}
                disabled={saving}
                onSubmit={(data) => void run("propose_amendment", data)}
              />
            ) : null}
            {role === "customer" && view.actions.includes("decide_amendment")
              ? view.amendments
                  .filter((item) => item.status === "proposed")
                  .map((item) => (
                    <div key={item.id} data-testid="amendment-proposal">
                      <p>
                        {item.summary} · {item.originalTotalToman} →{" "}
                        {item.proposedTotalToman ?? "—"} (
                        {item.differenceToman ?? 0})
                      </p>
                      <button
                        type="button"
                        disabled={saving}
                        data-testid="amendment-accept"
                        onClick={() =>
                          void run("decide_amendment", {
                            amendmentId: item.id,
                            decision: "accept",
                          })
                        }
                      >
                        {locale === "fa" ? "پذیرش" : "Accept"}
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        data-testid="amendment-reject"
                        onClick={() =>
                          void run("decide_amendment", {
                            amendmentId: item.id,
                            decision: "reject",
                          })
                        }
                      >
                        {locale === "fa" ? "رد" : "Reject"}
                      </button>
                    </div>
                  ))
              : null}
            {role === "artist" && view.actions.includes("confirm_quality") ? (
              <FileAction
                label={
                  locale === "fa" ? "ثبت کنترل کیفیت" : "Record quality control"
                }
                disabled={saving}
                testId="quality-control"
                onSubmit={(file, notes) =>
                  void run(
                    "confirm_quality",
                    { notes, matchesSpecification: true },
                    file,
                  )
                }
              />
            ) : null}
            {role === "artist" && view.actions.includes("reveal_artwork") ? (
              <FileAction
                label={locale === "fa" ? "رونمایی اثر" : "Reveal artwork"}
                disabled={saving}
                testId="artwork-reveal-action"
                onSubmit={(file, description) =>
                  void run("reveal_artwork", { description }, file)
                }
              />
            ) : null}
            {role === "customer" &&
            view.actions.includes("open_case") &&
            !embeddedJourney ? (
              <FileAction
                label={
                  locale === "fa" ? "گزارش مغایرت" : "Report a discrepancy"
                }
                disabled={saving}
                testId="discrepancy-report"
                purpose="dispute_evidence"
                onSubmit={(file, description) =>
                  void run(
                    "open_case",
                    { kind: "discrepancy", reason: description, description },
                    file,
                    "dispute_evidence",
                  )
                }
              />
            ) : null}
            {role === "customer" && view.actions.includes("confirm_address") ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  void run("confirm_address", {
                    addressId: String(data.get("addressId") ?? ""),
                    instructions: String(data.get("instructions") ?? ""),
                  });
                }}
              >
                <label>
                  {t.address}
                  <select
                    name="addressId"
                    required
                    data-testid="address-select"
                  >
                    {addresses.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.recipientName} — {item.address}
                      </option>
                    ))}
                  </select>
                </label>
                <input name="instructions" maxLength={500} />
                <button
                  type="submit"
                  disabled={saving || addresses.length === 0}
                >
                  {locale === "fa" ? "تأیید نشانی" : "Confirm address"}
                </button>
              </form>
            ) : null}
            {role === "artist" &&
            view.actions.includes("complete_packaging") ? (
              <button
                type="button"
                disabled={saving}
                data-testid="packaging-complete"
                onClick={() =>
                  void run("complete_packaging", {
                    notes:
                      locale === "fa"
                        ? "بسته‌بندی انجام شد."
                        : "Packaging completed.",
                  })
                }
              >
                {locale === "fa" ? "اتمام بسته‌بندی" : "Complete packaging"}
              </button>
            ) : null}
            {role === "artist" &&
            view.phase === "balance" &&
            view.reveals.length > 0 &&
            !view.fullySettled ? (
              <button
                type="button"
                disabled={saving}
                data-testid="request-settlement"
                onClick={() => {
                  if (!view) return;
                  setSaving(true);
                  setError("");
                  void requestCommissionSettlement(commissionId, {
                    operationId: crypto.randomUUID(),
                    expectedRevision: view.revision,
                  })
                    .then(() => load())
                    .catch((reason: unknown) =>
                      setError(
                        reason instanceof Error ? reason.message : t.retry,
                      ),
                    )
                    .finally(() => setSaving(false));
                }}
              >
                {locale === "fa" ? "درخواست تسویه" : "Request settlement"}
              </button>
            ) : null}
            {role === "artist" && view.actions.includes("dispatch") ? (
              <DispatchForm
                locale={locale}
                disabled={saving}
                onSubmit={(data) => void run("dispatch", data)}
              />
            ) : null}
            {role === "customer" &&
            view.actions.includes("confirm_delivery") ? (
              <button
                type="button"
                disabled={saving}
                data-testid="confirm-delivery"
                onClick={() =>
                  void run("confirm_delivery", {
                    mode: "customer",
                    note:
                      locale === "fa"
                        ? "اثر را دریافت کردم."
                        : "I received the artwork.",
                  })
                }
              >
                {locale === "fa"
                  ? "اثر را دریافت کردم"
                  : "I received the artwork"}
              </button>
            ) : null}
            {role === "customer" && view.actions.includes("submit_feedback") ? (
              <form
                data-testid="feedback-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  void run("submit_feedback", {
                    rating: Number(data.get("rating") ?? 0),
                    comment: String(data.get("comment") ?? ""),
                  });
                }}
              >
                <input
                  name="rating"
                  type="number"
                  min={1}
                  max={5}
                  required
                  defaultValue={5}
                />
                <textarea name="comment" required />
                <button type="submit" disabled={saving}>
                  {locale === "fa" ? "ثبت بازخورد" : "Send feedback"}
                </button>
              </form>
            ) : null}
            {role === "customer" &&
            (view.actions.includes("report_damage") ||
              view.actions.includes("open_case")) ? (
              <section
                className="production-dispute"
                data-testid="delivery-dispute"
              >
                <h3>
                  {locale === "fa"
                    ? "مشکل در تحویل یا مغایرت"
                    : "Delivery issue or discrepancy"}
                </h3>
                {view.actions.includes("open_case") ? (
                  <FileAction
                    label={
                      locale === "fa" ? "گزارش مغایرت" : "Report a discrepancy"
                    }
                    disabled={saving}
                    testId="discrepancy-report"
                    purpose="dispute_evidence"
                    onSubmit={(file, description) =>
                      void run(
                        "open_case",
                        {
                          kind: "discrepancy",
                          reason: description,
                          description,
                        },
                        file,
                        "dispute_evidence",
                      )
                    }
                  />
                ) : null}
                {view.actions.includes("report_damage") ? (
                  <FileAction
                    label={locale === "fa" ? "گزارش آسیب" : "Report damage"}
                    disabled={saving}
                    testId="damage-report"
                    purpose="dispute_evidence"
                    onSubmit={(file, description) =>
                      void run(
                        "report_damage",
                        { description },
                        file,
                        "dispute_evidence",
                      )
                    }
                  />
                ) : null}
              </section>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}

function formatDate(value: number | null, locale: "fa" | "en") {
  if (!value) return "—";
  return new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-GB", {
    dateStyle: "medium",
  }).format(value);
}

function ProgressForm({
  locale,
  disabled,
  stageId,
  onSubmit,
}: {
  locale: "fa" | "en";
  disabled: boolean;
  stageId: string;
  onSubmit: (data: Record<string, unknown>, file: File | null) => void;
}) {
  return (
    <form
      data-testid="progress-form"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const file = (data.get("file") as File | null)?.size
          ? (data.get("file") as File)
          : null;
        onSubmit(
          {
            stageId,
            description: String(data.get("description") ?? ""),
            visibility:
              data.get("visibility") === "internal" ? "internal" : "customer",
            advance: data.get("advance") === "on",
            feedbackRequested: data.get("feedback") === "on",
            blocking: data.get("blocking") === "on",
          },
          file,
        );
        form.reset();
      }}
    >
      <textarea name="description" required minLength={1} />
      <input name="file" type="file" accept="image/*,audio/*,.pdf,.txt" />
      <label>
        <input name="visibility" type="checkbox" value="internal" />
        {locale === "fa" ? "یادداشت داخلی" : "Internal note"}
      </label>
      <label>
        <input name="advance" type="checkbox" />
        {locale === "fa" ? "رفتن به مرحله بعد" : "Advance to the next stage"}
      </label>
      <label>
        <input name="feedback" type="checkbox" />
        {locale === "fa" ? "درخواست نظر مشتری" : "Request customer feedback"}
      </label>
      <button type="submit" disabled={disabled}>
        {locale === "fa" ? "ثبت پیشرفت" : "Publish progress"}
      </button>
    </form>
  );
}

function DelayForm({
  locale,
  disabled,
  onSubmit,
}: {
  locale: "fa" | "en";
  disabled: boolean;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  return (
    <form
      data-testid="delay-form"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        onSubmit({
          reason: String(data.get("reason") ?? ""),
          explanation: String(data.get("explanation") ?? ""),
          proposedCompletionAt: new Date(
            String(data.get("date") ?? ""),
          ).getTime(),
        });
      }}
    >
      <input name="reason" required />
      <textarea name="explanation" required />
      <input name="date" type="date" required />
      <button type="submit" disabled={disabled}>
        {locale === "fa" ? "ثبت تأخیر" : "Report delay"}
      </button>
    </form>
  );
}

function AmendmentForm({
  locale,
  disabled,
  onSubmit,
}: {
  locale: "fa" | "en";
  disabled: boolean;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  return (
    <form
      data-testid="amendment-form"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const amount = String(data.get("amount") ?? "").trim();
        onSubmit({
          summary: String(data.get("summary") ?? ""),
          specificationFields: { note: String(data.get("fields") ?? "") },
          ...(amount ? { proposedTotalToman: Number(amount) } : {}),
        });
      }}
    >
      <textarea name="summary" required />
      <input name="fields" />
      <input name="amount" inputMode="numeric" />
      <button type="submit" disabled={disabled}>
        {locale === "fa" ? "پیشنهاد تغییر" : "Propose change"}
      </button>
    </form>
  );
}

function FileAction({
  label,
  disabled,
  testId,
  purpose = "production_media",
  onSubmit,
}: {
  label: string;
  disabled: boolean;
  testId: string;
  purpose?: "production_media" | "dispute_evidence";
  onSubmit: (file: File, note: string) => void;
}) {
  return (
    <form
      data-testid={testId}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const file = data.get("file");
        if (!(file instanceof File) || file.size === 0) return;
        onSubmit(file, String(data.get("note") ?? ""));
      }}
    >
      <textarea name="note" required />
      <input name="file" type="file" accept="image/*" required />
      <button type="submit" disabled={disabled}>
        {label}
      </button>
      <input type="hidden" value={purpose} readOnly />
    </form>
  );
}

function DispatchForm({
  locale,
  disabled,
  onSubmit,
}: {
  locale: "fa" | "en";
  disabled: boolean;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  return (
    <form
      data-testid="dispatch-form"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const methodId = String(data.get("methodId") ?? "");
        onSubmit({
          methodId,
          carrierName: String(data.get("carrierName") ?? ""),
          trackingNumber: String(data.get("trackingNumber") ?? ""),
          trackingUrl: String(data.get("trackingUrl") ?? ""),
        });
      }}
    >
      <select name="methodId" defaultValue="agreed_post">
        <option value="agreed_post">
          {locale === "fa" ? "پست توافق‌شده" : "Agreed post"}
        </option>
        <option value="studio_handoff">
          {locale === "fa" ? "تحویل در کارگاه" : "Studio handoff"}
        </option>
      </select>
      <input name="carrierName" />
      <input name="trackingNumber" />
      <input name="trackingUrl" />
      <button type="submit" disabled={disabled}>
        {locale === "fa" ? "ثبت ارسال" : "Dispatch"}
      </button>
    </form>
  );
}
