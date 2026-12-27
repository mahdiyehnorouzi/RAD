const LOCALES = new Set(["fa", "en"]);

export function safeLocale(value: string | undefined) {
  return value && LOCALES.has(value) ? value : "fa";
}

/** Relative path only. A link is navigation, never a credential. */
export function commissionPath(input: {
  role: string;
  commissionId: string;
  locale?: string;
}) {
  if (!/^[A-Za-z0-9-]{1,80}$/.test(input.commissionId)) return null;
  const locale = safeLocale(input.locale);
  if (input.role === "artist")
    return `/${locale}/workshop/${input.commissionId}`;
  if (input.role === "manager" || input.role === "finance")
    return `/commissions#commissions/${encodeURIComponent(input.commissionId)}`;
  if (input.role === "customer")
    return `/${locale}/making/${input.commissionId}`;
  return null;
}

export function absoluteLink(origin: string | undefined, path: string | null) {
  if (!path || !origin) return "";
  let base: URL;
  try {
    base = new URL(origin);
  } catch {
    return "";
  }
  if (base.username || base.password || base.search || base.hash) return "";
  if (base.protocol !== "https:" && base.protocol !== "http:") return "";
  const target = new URL(path, base);
  if (target.origin !== base.origin) return "";
  return target.toString();
}
