"use client";

import {
  CUSTOMER_MILESTONES,
  presentCustomerCommission,
  type CustomerMilestoneId,
} from "@rad/types";
import type { MakingCommission } from "@/components/making/type";
import { useLocale } from "@/components/i18n";
import { StudioIcon, type StudioIconName } from "@/features/studio";
import styles from "./commission-journey.module.css";

const MILESTONE_ICON: Record<CustomerMilestoneId, StudioIconName> = {
  request: "layers",
  conversation: "chat",
  agreement: "handshake",
  deposit: "card",
  production: "vase",
  reveal: "sparkles",
  shipment: "truck",
  delivery: "gift",
};

const MILESTONE_HINT_FA: Record<CustomerMilestoneId, string> = {
  request: "ایده‌ات ثبت شده و تیم رَد آن را بررسی می‌کند.",
  conversation: "با هنرمند درباره جزئیات، اندازه و حس اثر حرف می‌زنید.",
  agreement: "قیمت، زمان و مشخصات نهایی را با هم می‌بندید.",
  deposit: "پیش‌پرداخت تأیید می‌شود تا ساخت شروع شود.",
  production: "هنرمند اثر را می‌سازد و خبرهای ساخت در همین مسیر می‌آید.",
  reveal: "اثر آماده می‌شود؛ رونمایی و تسویه در این مرحله انجام می‌شود.",
  shipment: "بسته‌بندی و ارسال یا تحویل در استودیو.",
  delivery: "اثر به دستت می‌رسد یا تحویل را تأیید می‌کنی.",
};

const MILESTONE_HINT_EN: Record<CustomerMilestoneId, string> = {
  request: "Your idea is logged and the RAD team is reviewing it.",
  conversation: "You and the artist align on details, size, and feel.",
  agreement: "You lock price, timing, and the final specification.",
  deposit: "The deposit is verified so making can begin.",
  production: "The artist makes the piece; making updates appear here.",
  reveal: "The finished work is revealed and the balance is settled.",
  shipment: "Packing, shipping, or studio handoff.",
  delivery: "You receive the work or confirm handoff.",
};

export function CommissionJourneyTimeline({
  commission,
  variant = "full",
}: {
  commission: MakingCommission;
  variant?: "full" | "sidebar";
}) {
  const { locale } = useLocale();
  const fa = locale === "fa";
  const view = presentCustomerCommission({
    lifecycle: commission.lifecycle,
    legacyStage: commission.lifecycle ? null : commission.stage,
  });
  const hints = fa ? MILESTONE_HINT_FA : MILESTONE_HINT_EN;

  return (
    <ol
      className={styles.timeline}
      data-variant={variant}
      data-testid={variant === "full" ? "customer-journey-timeline" : undefined}
      aria-label={fa ? "مسیر اثر" : "Journey"}
    >
      {CUSTOMER_MILESTONES.map((item, index) => {
        const position = index + 1;
        const state =
          position < view.index
            ? "done"
            : position === view.index
              ? "current"
              : "upcoming";
        return (
          <li
            key={item.id}
            className={styles.step}
            data-state={state}
            data-milestone={item.id}
            aria-current={state === "current" ? "step" : undefined}
          >
            <span className={styles.marker} aria-hidden="true">
              <StudioIcon name={MILESTONE_ICON[item.id]} size={16} />
            </span>
            <div className={styles.body}>
              <p className={styles.label}>{item[locale]}</p>
              {variant === "full" && state === "current" ? (
                <p className={styles.hint}>{hints[item.id]}</p>
              ) : null}
              {variant === "full" && state === "done" ? (
                <p className={styles.done}>{fa ? "انجام شد" : "Completed"}</p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
