"use client";
import "./workshop-card.css";

import Link from "next/link";
import { presentCustomerCommission } from "@rad/types";
import type { MakingCommission } from "@/components/making/type";
import { copy, deadlineWarning } from "@/lib/making";
import { useLocale } from "@/components/i18n";

export function WorkshopCard({ commission }: { commission: MakingCommission }) {
  const { locale, href, number } = useLocale();
  const progress = presentCustomerCommission({
    lifecycle: commission.lifecycle,
    legacyStage: commission.stage,
  });
  const warning = deadlineWarning(commission);
  return (
    <article className={`workshop-card${warning ? " warn" : ""}`}>
      <header>
        <span>{commission.id}</span>
        {warning ? (
          <b className="deadline">
            {locale === "fa" ? "مهلت نزدیک" : "Deadline soon"}
          </b>
        ) : null}
      </header>
      <h3>{copy(commission.title, locale)}</h3>
      <p>{progress.label[locale]}</p>
      <small>
        {commission.customerName} · {locale === "fa" ? "مرحله" : "Step"}{" "}
        {number(progress.index)}/{number(8)}
      </small>
      <Link
        className="button outline"
        href={href(`/workshop/${commission.id}`)}
      >
        {locale === "fa" ? "گشودن در کارگاه" : "Open in workshop"}
      </Link>
    </article>
  );
}
