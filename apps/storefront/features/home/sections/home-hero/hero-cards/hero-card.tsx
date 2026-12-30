"use client";

import { useRef, type CSSProperties } from "react";
import { heroCardCopy } from "@/features/home/const";
import type { HeroCard as HeroCardData } from "@/features/home/type";
import { useLocale } from "@/components/i18n";
import { ObjectStamp } from "@/components/identity";
import { formatRadDigits } from "@/components/product";
import { usePhotoMarkTone } from "@/components/product/listing/product-card/hooks";
import styles from "./hero-card.module.css";

const HERO_PHOTO_SIZE: Record<string, { width: number; height: number }> = {
  "/home/hero/work-01-wall-textile.webp": { width: 720, height: 900 },
  "/home/hero/work-02-stone-lamp.webp": { width: 720, height: 900 },
  "/home/hero/work-03-brass-incense-holder.webp": { width: 720, height: 900 },
  "/home/hero/work-04-ceramic-mug.webp": { width: 608, height: 976 },
  "/home/hero/work-05-ceramic-teapot.webp": { width: 644, height: 992 },
  "/home/hero/work-10-ivory-loop-vessel.webp": { width: 768, height: 1024 },
  "/home/hero/work-11-terracotta-mirror.webp": { width: 768, height: 1024 },
  "/home/hero/work-12-olive-candlestick.webp": { width: 768, height: 1024 },
  "/home/hero/work-13-geometric-textile.webp": { width: 768, height: 1024 },
};

export function HeroCard({
  card,
  position,
  offset,
  wrapping,
  turned,
  visible,
  onSelect,
  onTurn,
}: {
  card: HeroCardData;
  /** 1-based place in the fan, pencilled on the photograph like a product card's number. */
  position: number;
  /** Signed distance from the centre: 0 is the card on show, 1 the next one toward the reading end. */
  offset: number;
  wrapping: boolean;
  turned: boolean;
  visible: boolean;
  onSelect: () => void;
  onTurn: () => void;
}) {
  const { locale, number } = useLocale();
  const copy = heroCardCopy[locale];
  const isActive = offset === 0;
  const showsBack = isActive && turned;
  const digits = formatRadDigits(position, number, locale);
  const photoRef = useRef<HTMLImageElement>(null);
  const markTone = usePhotoMarkTone(photoRef, visible && !showsBack, card.src);
  const photoSize = HERO_PHOTO_SIZE[card.src];

  return (
    <div
      className={styles.heroCard}
      data-tone={card.tone}
      data-active={isActive}
      data-turned={showsBack}
      data-wrapping={wrapping}
      data-visible={visible || undefined}
      hidden={!visible}
      style={
        {
          "--o": offset,
          "--abs": Math.abs(offset),
          zIndex: 10 - Math.abs(offset),
        } as CSSProperties
      }
    >
      <div className={styles.heroCardDeal}>
        <div className={styles.heroCardSheet}>
          <div
            className={`${styles.heroCardFace} ${styles.heroCardFront}`}
            inert={showsBack}
          >
            <span className={styles.heroCardFrame} aria-hidden="true" />
            <span className={styles.heroCardWindow}>
              {visible ? (
                <img
                  ref={photoRef}
                  src={card.src}
                  alt={card.alt}
                  width={photoSize?.width}
                  height={photoSize?.height}
                  draggable={false}
                  loading={isActive ? "eager" : "lazy"}
                  fetchPriority={isActive ? "high" : "low"}
                  decoding={isActive ? "sync" : "async"}
                />
              ) : null}
            </span>
            <span
              className={`photo-mark ${styles.heroCardMark}`}
              data-mark-tone={markTone}
              aria-hidden="true"
            >
              <b>{digits}</b>
              <svg viewBox="0 0 64 8" focusable="false">
                <path d="M2 5.6c8.6-2.8 18.4-3.5 28.6-2.5 9.6.9 19.2 1.1 31.4-1.9" />
              </svg>
              <small>RĀD</small>
            </span>
            <span className={styles.heroCardPin} aria-hidden="true" />
            <button
              type="button"
              className={styles.heroCardHit}
              aria-label={
                isActive
                  ? copy.turnOver(card.title)
                  : copy.bringForward(card.title)
              }
              onClick={isActive ? onTurn : onSelect}
            />
          </div>

          <div
            className={`${styles.heroCardFace} ${styles.heroCardBack}`}
            inert={!showsBack}
            aria-hidden={!showsBack}
          >
            <button
              type="button"
              className={styles.heroCardHit}
              aria-label={copy.turnBack}
              onClick={onTurn}
            />
            <span className={styles.heroCardPin} aria-hidden="true" />
            <p className={styles.heroCardLabel}>{card.title}</p>
            {card.noteArt ? (
              <img
                className={`${styles.heroCardNote} ${styles.ink}`}
                src={card.noteArt}
                alt={card.note}
                draggable={false}
                loading="lazy"
              />
            ) : (
              <p className={styles.heroCardNote}>{card.note}</p>
            )}
            <ObjectStamp
              className={styles.heroCardStamp}
              radNumber={position}
              code={digits}
              year={`${number(1)}/${number(1)}`}
              label={copy.stamp(digits)}
              emblem="sprig"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
