"use client";
import "./workshop-board.css";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api/client";
import { useMaking } from "@/hooks/use-making-workspace";
import { useLocale } from "@/components/i18n";
import { useCommerce } from "@/components/commerce";
import { groupWorkshopCommissions } from "./group-commissions";
import { WorkshopCard } from "./workshop-card";
import type { MakingCommission } from "@/components/making/type";
import { CardListSkeleton } from "@/components/ui/skeleton";

type WorkshopCapacity = {
  status: string;
  available: boolean;
  unavailableUntil: string | null;
  capacity: number;
  autoAssignEnabled: boolean;
  workload: number;
  remainingCapacity: number;
};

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
      <h2>
        {title} · {items.length}
      </h2>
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
  const grouped = useMemo(
    () => groupWorkshopCommissions(commissions),
    [commissions],
  );
  const activeCount = commissions.length - grouped.archive.length;
  const artistId = user?.role === "artist" ? user.id : null;
  const [capacity, setCapacity] = useState<WorkshopCapacity | null>(null);
  const [capacityFailed, setCapacityFailed] = useState(false);
  useEffect(() => {
    if (!artistId) return;
    let cancelled = false;
    const load = () => {
      void api<WorkshopCapacity | null>("/commissions/workshop/capacity", {
        cache: "no-store",
      })
        .then((profile) => {
          if (!cancelled) {
            setCapacity(profile);
            setCapacityFailed(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setCapacity(null);
            setCapacityFailed(true);
          }
        });
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", load);
    };
  }, [artistId, activeCount]);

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
      <section
        className="workshop-capacity"
        aria-label={locale === "fa" ? "ظرفیت کارگاه" : "Workshop capacity"}
      >
        <p>
          {locale === "fa" ? "سفارش‌های فعال" : "Active orders"}:{" "}
          {number(capacity?.workload ?? activeCount)}
        </p>
        {artistId && capacity ? (
          <>
            <p>
              {locale === "fa" ? "ظرفیت هم‌زمان" : "Concurrent capacity"}:{" "}
              {number(capacity.capacity)}
            </p>
            <p>
              {locale === "fa" ? "ظرفیت باقی‌مانده" : "Available capacity"}:{" "}
              {number(capacity.remainingCapacity)}
            </p>
            <p>
              {capacity.status === "active" &&
              capacity.available &&
              (!capacity.unavailableUntil ||
                Date.parse(capacity.unavailableUntil) <= Date.now())
                ? locale === "fa"
                  ? "در دسترس"
                  : "Available"
                : locale === "fa"
                  ? "در دسترس نیست"
                  : "Unavailable"}
            </p>
            {capacity.unavailableUntil &&
            Date.parse(capacity.unavailableUntil) > Date.now() ? (
              <p>
                {locale === "fa" ? "عدم دسترسی تا" : "Unavailable until"}:{" "}
                {new Date(capacity.unavailableUntil).toLocaleDateString(
                  locale === "fa" ? "fa-IR" : "en-US",
                )}
              </p>
            ) : null}
            <p>
              {capacity.autoAssignEnabled
                ? locale === "fa"
                  ? "تخصیص خودکار فعال"
                  : "Auto-assignment on"
                : locale === "fa"
                  ? "تخصیص خودکار متوقف"
                  : "Auto-assignment off"}
            </p>
          </>
        ) : artistId ? (
          <p role="status">
            {capacityFailed
              ? locale === "fa"
                ? "ظرفیت بارگذاری نشد."
                : "Capacity could not be loaded."
              : locale === "fa"
                ? "اطلاعات ظرفیت هنوز در دسترس نیست."
                : "Capacity information is not available yet."}
          </p>
        ) : null}
      </section>
      <div className="workshop-columns">
        {[
          { title: t("workshopNeeds"), items: grouped.needs },
          { title: t("workshopWaiting"), items: grouped.waiting },
          {
            title:
              locale === "fa"
                ? "در انتظار تأیید پرداخت"
                : "Awaiting verified payment",
            items: grouped.payment,
          },
          { title: t("workshopStages"), items: grouped.rest },
          {
            title: locale === "fa" ? "سوابق سفارش‌ها" : "Order history",
            items: grouped.archive,
          },
        ]
          .filter((group) => group.items.length > 0)
          .map((group) => (
            <WorkshopColumn
              key={group.title}
              title={group.title}
              items={group.items}
              empty={t("workshopQuiet")}
            />
          ))}
        {!commissions.length ? (
          <p className="making-empty">{t("workshopQuiet")}</p>
        ) : null}
      </div>
    </section>
  );
}
