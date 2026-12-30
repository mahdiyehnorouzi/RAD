"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, NativeSelect, TextField } from "@rad/ui";
import {
  COMMISSION_NOTIFICATION_STATUS_OPTIONS,
  commissionNotificationEventLabel,
  commissionNotificationRoleLabel,
  commissionNotificationStatusLabel,
  commissionSmsModeLabel,
} from "@rad/types";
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

function formatWhen(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("fa-IR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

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
        حالت پیامک: {rows ? commissionSmsModeLabel(rows.mode) : "…"} · قالب
        تأییدشده:{" "}
        {rows?.templatesConfigured
          ? "پیکربندی شده"
          : "هنوز شناسه قالب زنده ندارد"}
      </p>
      <label>
        وضعیت
        <NativeSelect
          value={status}
          data-testid="notification-status-filter"
          onChange={(event) => setStatus(event.target.value)}
        >
          {COMMISSION_NOTIFICATION_STATUS_OPTIONS.map((item) => (
            <option key={item || "all"} value={item}>
              {item ? commissionNotificationStatusLabel(item) : "همه"}
            </option>
          ))}
        </NativeSelect>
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
                  <td>
                    <span title={row.eventType}>
                      {commissionNotificationEventLabel(row.eventType)}
                    </span>
                  </td>
                  <td>{commissionNotificationRoleLabel(row.recipientRole)}</td>
                  <td>{row.maskedPhone ?? "—"}</td>
                  <td>{commissionNotificationStatusLabel(row.status)}</td>
                  <td>{row.attemptCount}</td>
                  <td className="commission-card-id">
                    {row.providerReference ?? "—"}
                  </td>
                  <td>{row.errorCategory ?? "—"}</td>
                  <td>{formatWhen(row.nextAttemptAt)}</td>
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
        <TextField
          value={reason}
          data-testid="notification-reason"
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
    </section>
  );
}
