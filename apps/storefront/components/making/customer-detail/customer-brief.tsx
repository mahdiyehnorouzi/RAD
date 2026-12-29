"use client";

import { useState } from "react";
import { useLocale } from "@/components/i18n";
import type { MakingCommission } from "@/components/making/type";
import {
  colorSwatches,
  permissionView,
  safeAttachmentSrc,
} from "../brief-display";
import {
  commissionBudgetLabel,
  commissionCategoryLabel,
  commissionFinishLabel,
  commissionPatternLabel,
  commissionSizeLabel,
  commissionSubcategoryLabel,
  commissionTimelineLabel,
  customerIdeaText,
} from "@/lib/making/commission-summary";
import styles from "./customer-brief.module.css";

function BriefImage({ src, alt }: { src: string; alt: string }) {
  const { locale } = useLocale();
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const fa = locale === "fa";
  return (
    <li>
      {phase === "error" ? (
        <p className="making-file-error">
          {fa ? "این تصویر باز نشد." : "This image could not be opened."}
        </p>
      ) : (
        <img
          src={src}
          alt={alt}
          data-loading={phase === "loading" || undefined}
          onLoad={() => setPhase("ready")}
          onError={() => setPhase("error")}
        />
      )}
      <a href={src} download>
        {fa ? "دانلود تصویر" : "Download image"}
      </a>
    </li>
  );
}

function meaningful(value: string | undefined | null) {
  const text = value?.trim() ?? "";
  return text || null;
}

export function CustomerBrief({
  commission,
}: {
  commission: MakingCommission;
}) {
  const { locale, t } = useLocale();
  const fa = locale === "fa";
  const idea = customerIdeaText(commission.brief.concept, locale);
  const images = [
    ...(commission.brief.images ?? []),
    ...(commission.brief.image &&
    !(commission.brief.images ?? []).includes(commission.brief.image)
      ? [commission.brief.image]
      : []),
  ]
    .map((src) => safeAttachmentSrc(src))
    .filter((src): src is string => Boolean(src));
  const voice = safeAttachmentSrc(commission.brief.voice);
  const voiceMissing = Boolean(commission.brief.voice) && !voice;
  const swatches = colorSwatches(commission.brief.colors, locale);
  const permission = permissionView(commission.brief.permission, locale);
  const size = commissionSizeLabel(commission.brief, locale);
  const finish = commissionFinishLabel(commission.brief, locale);
  const pattern = commissionPatternLabel(commission.brief, locale);
  const budget = commissionBudgetLabel(commission.brief, locale);
  const timeline = commissionTimelineLabel(commission.brief, locale);
  const usage = meaningful(commission.brief.intendedUse);
  const category = commissionCategoryLabel(commission.brief, locale);
  const subcategory = commissionSubcategoryLabel(commission.brief, locale);
  const [audioError, setAudioError] = useState(false);

  const detailRows = [
    usage ? { label: fa ? "کاربرد" : "Use", value: usage } : null,
    category ? { label: fa ? "دسته‌بندی" : "Category", value: category } : null,
    subcategory && subcategory !== category
      ? { label: fa ? "زیردسته‌بندی" : "Subcategory", value: subcategory }
      : null,
    timeline
      ? { label: fa ? "زمان درخواستی" : "Timing", value: timeline }
      : null,
    size ? { label: fa ? "ابعاد" : "Size", value: size } : null,
    finish ? { label: fa ? "سطح" : "Surface", value: finish } : null,
    pattern ? { label: fa ? "طرح و بافت" : "Pattern", value: pattern } : null,
    budget ? { label: fa ? "بودجه" : "Budget", value: budget } : null,
    meaningful(commission.brief.material)
      ? {
          label: fa ? "جنس" : "Material",
          value: commission.brief.material.trim(),
        }
      : null,
    meaningful(commission.brief.feeling)
      ? {
          label: fa ? "حس کار" : "Mood",
          value: commission.brief.feeling!.trim(),
        }
      : null,
    typeof commission.brief.freedom === "number"
      ? {
          label: fa ? "آزادی سازنده" : "Maker freedom",
          value: `${commission.brief.freedom}%`,
        }
      : null,
  ].filter((row): row is { label: string; value: string } => Boolean(row));

  const hasIdea =
    Boolean(idea) || images.length > 0 || Boolean(voice) || voiceMissing;
  const hasDetails =
    detailRows.length > 0 ||
    swatches.length > 0 ||
    permission.state !== "missing";
  if (!hasIdea && !hasDetails) return null;

  return (
    <div className={styles.stack}>
      {hasIdea ? (
        <section className={styles.card} aria-labelledby="making-brief-title">
          <h2 id="making-brief-title">{fa ? "ایده‌ی تو" : "Your idea"}</h2>
          {idea ? <p className={styles.idea}>{idea}</p> : null}
          {voice ? (
            <div className="making-voice">
              <audio
                controls
                src={voice}
                aria-label={fa ? "صدای ایده‌ی شما" : "Your recorded idea"}
                onError={() => setAudioError(true)}
              />
              {audioError ? (
                <p className="making-file-error" role="alert">
                  {fa
                    ? "این فایل صوتی پخش نشد."
                    : "This audio could not be played."}
                </p>
              ) : null}
              <a href={voice} download>
                {fa ? "دانلود صدا" : "Download audio"}
              </a>
            </div>
          ) : null}
          {voiceMissing ? (
            <p className="making-file-error">
              {fa
                ? "فایل صوتی این درخواست در دسترس نیست."
                : "The audio for this request is not available."}
            </p>
          ) : null}
          {images.length ? (
            <ul className="making-brief-images">
              {images.map((src, index) => (
                <BriefImage
                  key={`${src.slice(0, 24)}-${index}`}
                  src={src}
                  alt={t("generatedAlt")}
                />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      {hasDetails ? (
        <section className={styles.card} aria-labelledby="making-details-title">
          <h2 id="making-details-title">
            {fa ? "جزئیات ثبت‌شده" : "Submitted details"}
          </h2>
          <dl className={styles.rows}>
            {detailRows.map((row) => (
              <div key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
            {swatches.length ? (
              <div>
                <dt>{fa ? "رنگ‌های انتخاب‌شده" : "Selected colours"}</dt>
                <dd>
                  <ul className={`making-swatches ${styles.swatches}`}>
                    {swatches.map((swatch) => (
                      <li key={swatch.key}>
                        {swatch.background ? (
                          <i
                            style={{ background: swatch.background }}
                            aria-hidden="true"
                          />
                        ) : null}
                        <span>{swatch.label}</span>
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            ) : null}
            {permission.state === "missing" ? null : (
              <div>
                <dt>{fa ? "آزادی خلاقه هنرمند" : "Artist creative freedom"}</dt>
                <dd>{permission.text}</dd>
              </div>
            )}
          </dl>
        </section>
      ) : null}
    </div>
  );
}
