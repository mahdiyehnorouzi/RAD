"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@rad/ui";
import { api } from "../lib/api";

type NotificationRow = {
  id: string;
  eventType: string;
  recipientRole: string;
  templateKey: string;
  status: string;
  attemptCount: number;
  nextAttemptAt: string | null;
  submittedAt: string | null;
  providerReference: string | null;
  errorCategory: string | null;
  maskedPhone: string | null;
};

type NotificationList = {
  items: NotificationRow[];
  templatesConfigured: boolean;
  mode: string;
};

const statuses = [
  "",
  "pending",
  "processing",
  "submitted",
  "delivered",
  "retry_scheduled",
  "failed",
  "suppressed",
  "reconciliation_required",
];

export function CommissionNotificationPanel({
  commissionId,
  canWrite,
  canReviewFinance,
}: {
  commissionId: string;
  canWrite: boolean;
  canReviewFinance: boolean;
}) {
  const [status, setStatus] = useState("");
  const [rows, setRows] = useState<NotificationList | null>(null);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const query = new URLSearchParams({ commissionId });
      if (status) query.set("status", status);
      setRows(
        await api<NotificationList>(
          `/admin/commission-notifications?${query.toString()}`,
        ),
      );
    } catch (reason) {
      setRows(null);
      setError(
        reason instanceof Error ? reason.message : "اعلان‌ها خوانده نشد.",
      );
    }
  }, [commissionId, status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(id: string, action: "retry" | "suppress") {
    setError("");
    try {
      await api(`/admin/commission-notifications/${id}/${action}`, {
        method: "POST",
        body: JSON.stringify({ reason: reason.trim() || "بررسی عملیاتی" }),
      });
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "عملیات انجام نشد.");
    }
  }

  return (
    <section data-testid="commission-notifications">
      <p>
        حالت پیامک: {rows?.mode ?? "…"} · قالب تأییدشده:{" "}
        {rows?.templatesConfigured
          ? "پیکربندی شده"
          : "هنوز شناسه قالب زنده ندارد"}
      </p>
      <label>
        وضعیت
        <select
          value={status}
          data-testid="notification-status-filter"
          onChange={(event) => setStatus(event.target.value)}
        >
          {statuses.map((item) => (
            <option key={item || "all"} value={item}>
              {item || "همه"}
            </option>
          ))}
        </select>
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <div className="commission-notification-scroll">
        <table>
          <thead>
            <tr>
              <th>رویداد</th>
              <th>نقش</th>
              <th>شماره</th>
              <th>وضعیت</th>
              <th>تلاش</th>
              <th>مرجع</th>
              <th>خطا</th>
              <th>تلاش بعد</th>
            </tr>
          </thead>
          <tbody>
            {(rows?.items ?? []).map((row) => {
              const financial =
                row.templateKey.includes("deposit") ||
                row.templateKey.includes("receipt") ||
                row.templateKey.includes("refund") ||
                row.templateKey.includes("settlement") ||
                row.templateKey.includes("reconciliation");
              const canAct = financial ? canReviewFinance : canWrite;
              return (
                <tr key={row.id} data-testid={`notification-${row.status}`}>
                  <td>{row.eventType}</td>
                  <td>{row.recipientRole}</td>
                  <td>{row.maskedPhone ?? "—"}</td>
                  <td>{row.status}</td>
                  <td>{row.attemptCount}</td>
                  <td>{row.providerReference ?? "—"}</td>
                  <td>{row.errorCategory ?? "—"}</td>
                  <td>{row.nextAttemptAt ?? "—"}</td>
                  <td>
                    {canAct &&
                    [
                      "failed",
                      "suppressed",
                      "reconciliation_required",
                      "retry_scheduled",
                    ].includes(row.status) ? (
                      <Button
                        data-testid={`retry-${row.id}`}
                        onClick={() => void act(row.id, "retry")}
                      >
                        ارسال دوباره
                      </Button>
                    ) : null}
                    {canAct &&
                    row.status !== "submitted" &&
                    row.status !== "delivered" ? (
                      <Button
                        data-testid={`suppress-${row.id}`}
                        onClick={() => void act(row.id, "suppress")}
                      >
                        توقف
                      </Button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <label>
        دلیل اقدام
        <input
          value={reason}
          data-testid="notification-reason"
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
    </section>
  );
}
