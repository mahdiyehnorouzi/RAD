"use client";

import { useCallback, useEffect, useState } from "react";
import type { CommissionProductionView } from "@rad/types";
import { Button, TextArea } from "@rad/ui";
import { api } from "../lib/api";

export function CommissionProductionPanel({
  commissionId,
  canWrite,
}: {
  commissionId: string;
  canWrite: boolean;
}) {
  const [view, setView] = useState<CommissionProductionView | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setView(
        await api<CommissionProductionView>(
          `/commissions/${commissionId}/production`,
        ),
      );
    } catch (reason) {
      setView(null);
      setError(
        reason instanceof Error ? reason.message : "وضعیت تولید خوانده نشد.",
      );
    } finally {
      setLoading(false);
    }
  }, [commissionId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(type: string, data: Record<string, unknown> = {}) {
    if (!view || saving) return;
    setSaving(true);
    setError("");
    try {
      await api(`/commissions/${commissionId}/production`, {
        method: "POST",
        body: JSON.stringify({
          operationId: crypto.randomUUID(),
          expectedRevision: view.revision,
          type,
          data,
        }),
      });
      setNote("");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "دستور انجام نشد.");
    } finally {
      setSaving(false);
    }
  }

  if (loading && !view)
    return <p className="admin-loading">در حال خواندن تولید…</p>;

  return (
    <section data-testid="admin-production-panel">
      {error ? (
        <p role="alert">
          {error} <Button onClick={() => void load()}>تلاش دوباره</Button>
        </p>
      ) : null}
      {!view ? <p>وضعیت تولید در دسترس نیست.</p> : null}
      {view ? (
        <>
          <p>
            {(
              {
                other: "هنوز وارد مرحله ساخت نشده",
                active: "در حال ساخت",
                paused: "متوقف",
                delayed: "با تأخیر",
              } as Record<string, string>
            )[view.operationalStatus] ?? view.operationalStatus}{" "}
            · بازنگری {view.revision}
            {view.blocking ? " · متوقف" : ""}
          </p>
          <ol>
            {view.stages.map((stage) => (
              <li key={stage.id} data-state={stage.state}>
                {stage.label.fa}
              </li>
            ))}
          </ol>
          <p>
            تاریخ اولیه: {view.originalEstimatedCompletionAt ?? "—"} · فعلی:{" "}
            {view.estimatedCompletionAt ?? "—"}
          </p>
          {view.cases.map((item) => (
            <article key={item.id}>
              <p>
                {item.kind} · {item.status} · {item.reason}
              </p>
              <p>{item.description}</p>
              {item.resolution ? <p>{item.resolution}</p> : null}
              {canWrite &&
              view.actions.includes("manage_case") &&
              item.status !== "resolved" ? (
                <>
                  <Button
                    disabled={saving || note.trim().length < 3}
                    data-testid="resolve-case"
                    onClick={() =>
                      void run("manage_case", {
                        caseId: item.id,
                        action: "resolve",
                        note,
                      })
                    }
                  >
                    ثبت رسیدگی
                  </Button>
                  <Button
                    disabled={saving || note.trim().length < 3}
                    data-testid="remake-case"
                    onClick={() =>
                      void run("manage_case", {
                        caseId: item.id,
                        action: "remake",
                        note,
                      })
                    }
                  >
                    ساخت دوباره
                  </Button>
                </>
              ) : null}
            </article>
          ))}
          {canWrite ? (
            <label>
              یادداشت رسیدگی
              <TextArea
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
          ) : null}
          {canWrite && view.actions.includes("complete_commission") ? (
            <Button
              disabled={saving}
              data-testid="complete-commission"
              onClick={() => void run("complete_commission")}
            >
              تکمیل سفارش
            </Button>
          ) : null}
          {view.shipment.dispatchedAt ? (
            <p>
              ارسال شده · {view.shipment.carrierName || "بدون حامل"} ·{" "}
              {view.shipment.trackingNumber || "بدون رهگیری"}
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
