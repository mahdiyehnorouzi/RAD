"use client";

import { useEffect, useState } from "react";
import { usePublicPathname } from "@/hooks/use-public-pathname";
import {
  HOME_INTRO_IDS,
  isHomePath,
  journeyNavLinksForPath,
} from "../const/journey-nav";

/**
 * Homepage: hide journey links while the hero, ready-works, or custom-order
 * sections are still reachable. Other routes follow the centralized path map.
 */
export function useJourneyNav() {
  const pathname = usePublicPathname();
  const links = journeyNavLinksForPath(pathname);
  const isHome = isHomePath(pathname);
  const [homePassed, setHomePassed] = useState(false);
  const [trackedPath, setTrackedPath] = useState(pathname);

  if (pathname !== trackedPath) {
    setTrackedPath(pathname);
    setHomePassed(false);
  }

  useEffect(() => {
    if (!isHome) return undefined;

    const nodes = HOME_INTRO_IDS.map((id) =>
      document.getElementById(id),
    ).filter((node): node is HTMLElement => Boolean(node));

    if (nodes.length === 0) {
      return undefined;
    }

    const visibleIds = new Set<string>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visibleIds.add(entry.target.id);
        else visibleIds.delete(entry.target.id);
      }
      setHomePassed(visibleIds.size === 0);
    });

    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [isHome, pathname]);

  const visible = links !== "none" && (isHome ? homePassed : true);

  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia("(max-width: 900px)");
    const sync = () => {
      const mobileBar = visible && media.matches;
      root.dataset.journeyBar = mobileBar ? "visible" : "hidden";
      root.style.setProperty(
        "--journey-bar-height",
        mobileBar ? "44px" : "0px",
      );
    };
    sync();
    media.addEventListener("change", sync);
    return () => {
      media.removeEventListener("change", sync);
      root.dataset.journeyBar = "hidden";
      root.style.setProperty("--journey-bar-height", "0px");
    };
  }, [visible]);

  return { visible, links, isHome };
}
