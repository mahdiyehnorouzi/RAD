"use client";
import "./workshop-board.css";

import { useMemo } from "react";
import { useMaking } from "@/hooks/use-making-workspace";
import { useLocale } from "@/components/i18n";
import { useCommerce } from "@/components/commerce";
import { groupWorkshopCommissions } from "./group-commissions";
import { WorkshopCard } from "./workshop-card";
import type {MakingCommission} from "@/components/making/type";
import { CardListSkeleton } from "@/components/ui/skeleton";

function WorkshopColumn({
  title,
  items,
  empty,
}: {
  title: string;
  items: MakingCommission[];
  empty: string;
}) {
  return (
    <section>
      <h2>{title} · {items.length}</h2>
      {items.length ? (
        items.map((item) => <WorkshopCard key={item.id} commission={item} />)
      ) : (
        <p className="making-empty">{empty}</p>
      )}
    </section>
  );
}

export function ArtistWorkshopBoard() {
  const { commissions, ready, mode } = useMaking();
  const { user } = useCommerce();
  const { t, href, locale, number } = useLocale();
  const grouped = useMemo(() => groupWorkshopCommissions(commissions), [commissions]);

  if (!user) {
    return (
      <section className="workshop-page section">
        <header className="making-heading">
          <span className="eyebrow">{t("workshopEyebrow")}</span>
          <h1>{t("workshopTitle")}</h1>
          <p>{t("workshopNeedMaker")}</p>
          <a className="button" href={href("/account")}>
            {t("login")}
          </a>
        </header>
      </section>
    );
  }

  if (mode !== "maker") {
    return (
      <section className="workshop-page section">
        <header className="making-heading">
          <span className="eyebrow">{t("workshopEyebrow")}</span>
          <h1>{t("workshopTitle")}</h1>
          <p>{t("workshopCustomerRedirect")}</p>
          <a className="button" href={href("/account/making")}>
            {t("myMakingOrders")}
          </a>
        </header>
      </section>
    );
  }

  if (!ready) {
    return (
      <section className="workshop-page section">
        <CardListSkeleton count={3} className="workshop-columns" />
      </section>
    );
  }

  return (
    <section className="workshop-page section">
      <header className="making-heading">
        <span className="eyebrow">{t("workshopEyebrow")}</span>
        <h1>{t("workshopTitle")}</h1>
        <p>{t("workshopBody")}</p>
      </header>
      <p role="status">
        {locale === "fa" ? "سفارش‌های فعال" : "Active orders"}: {number(commissions.length - grouped.archive.length)}
      </p>
      <div className="workshop-columns">
        {[
          { title: t("workshopNeeds"), items: grouped.needs },
          { title: t("workshopWaiting"), items: grouped.waiting },
          { title: locale === "fa" ? "در انتظار تأیید پرداخت" : "Awaiting verified payment", items: grouped.payment },
          { title: t("workshopStages"), items: grouped.rest },
          { title: locale === "fa" ? "سوابق سفارش‌ها" : "Order history", items: grouped.archive },
        ].filter((group) => group.items.length > 0).map((group) => (
          <WorkshopColumn key={group.title} title={group.title} items={group.items} empty={t("workshopQuiet")} />
        ))}
        {!commissions.length ? <p className="making-empty">{t("workshopQuiet")}</p> : null}
      </div>
    </section>
  );
}
