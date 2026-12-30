export type JourneyNavLinks = "both" | "ready" | "custom" | "none";

export const HOME_INTRO_IDS = [
  "home-hero",
  "home-ready-works",
  "home-custom-order",
] as const;

const HIDDEN_PREFIXES = [
  "/cart",
  "/checkout",
  "/account",
  "/orders",
  "/making",
  "/studio/start",
] as const;

function normalizePath(pathname: string) {
  return pathname.replace(/\/$/, "") || "/";
}

function matchesPrefix(path: string, prefix: string) {
  return path === prefix || path.startsWith(`${prefix}/`);
}

/** Central route map for the contextual header links. */
export function journeyNavLinksForPath(pathname: string): JourneyNavLinks {
  const path = normalizePath(pathname);

  if (path === "/") return "both";
  if (path === "/products") return "custom";
  if (path === "/studio") return "ready";
  if (HIDDEN_PREFIXES.some((prefix) => matchesPrefix(path, prefix))) {
    return "none";
  }
  if (path.startsWith("/products/")) return "both";
  if (path === "/about" || path === "/collaboration") return "both";

  return "both";
}

export function isHomePath(pathname: string) {
  return normalizePath(pathname) === "/";
}
