"use client";

import { useEffect, useState } from "react";

/** How far from the centre card a photograph stays on show. Matches tokens.css breakpoints. */
export function useHeroVisibleRange() {
  const [range, setRange] = useState(2);

  useEffect(() => {
    const phone = window.matchMedia("(max-width: 600px)");
    const tablet = window.matchMedia("(max-width: 900px)");
    const sync = () => {
      if (phone.matches || tablet.matches) setRange(2);
      else setRange(4);
    };
    sync();
    phone.addEventListener("change", sync);
    tablet.addEventListener("change", sync);
    return () => {
      phone.removeEventListener("change", sync);
      tablet.removeEventListener("change", sync);
    };
  }, []);

  return range;
}
