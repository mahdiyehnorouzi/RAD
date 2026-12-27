"use client";

import { useEffect, useState, type RefObject } from "react";
import { samplePhotoMarkLuminance } from "@/lib/image/sample-photo-luminance";

export type PhotoMarkTone = "light" | "dark";

const MARK_LUMINANCE_THRESHOLD = 0.54;

function toneFromLuminance(luminance: number | null): PhotoMarkTone {
  if (luminance == null) return "dark";
  return luminance < MARK_LUMINANCE_THRESHOLD ? "light" : "dark";
}

/** Picks light or dark ink for the pencilled number from the photo under the mark. */
export function usePhotoMarkTone(
  imageRef: RefObject<HTMLImageElement | null>,
  active = true,
  imageKey = "",
) {
  const [tone, setTone] = useState<PhotoMarkTone>("dark");

  useEffect(() => {
    if (!active) return;
    const img = imageRef.current;
    if (!img) return;

    const measure = () => setTone(toneFromLuminance(samplePhotoMarkLuminance(img)));

    measure();
    img.addEventListener("load", measure);
    window.addEventListener("resize", measure);
    return () => {
      img.removeEventListener("load", measure);
      window.removeEventListener("resize", measure);
    };
  }, [active, imageKey]);

  return tone;
}

/** Same as {@link usePhotoMarkTone}, but finds `.product-photo` inside a stage node. */
export function useProductCardMarkTone(
  stageRef: RefObject<HTMLElement | null>,
  active = true,
  imageKey = "",
) {
  const [tone, setTone] = useState<PhotoMarkTone>("dark");

  useEffect(() => {
    if (!active) return;
    const root = stageRef.current;
    if (!root) return;

    const measure = () => {
      const img = root.querySelector<HTMLImageElement>("img.product-photo");
      if (!img) {
        setTone("dark");
        return;
      }
      setTone(toneFromLuminance(samplePhotoMarkLuminance(img)));
    };

    measure();
    const img = root.querySelector<HTMLImageElement>("img.product-photo");
    img?.addEventListener("load", measure);
    window.addEventListener("resize", measure);
    return () => {
      img?.removeEventListener("load", measure);
      window.removeEventListener("resize", measure);
    };
  }, [active, imageKey]);

  return tone;
}