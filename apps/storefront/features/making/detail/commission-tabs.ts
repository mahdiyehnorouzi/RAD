export const CUSTOMER_DETAIL_TABS = [
  "summary",
  "journey",
  "conversation",
  "agreement",
] as const;

export type CustomerDetailTab = (typeof CUSTOMER_DETAIL_TABS)[number];

/** Tab selection is URL state. It is not part of the commission fetch key. */
export function readCommissionTab(
  search: string,
  hash = "",
): CustomerDetailTab {
  const fromHash = hash.replace(/^#/, "");
  if (CUSTOMER_DETAIL_TABS.includes(fromHash as CustomerDetailTab)) {
    return fromHash as CustomerDetailTab;
  }
  const params = new URLSearchParams(search);
  const value = params.get("tab");
  if (CUSTOMER_DETAIL_TABS.includes(value as CustomerDetailTab)) {
    return value as CustomerDetailTab;
  }
  if (params.get("payment")) return "agreement";
  return "summary";
}

export function writeCommissionTabHash(tab: CustomerDetailTab) {
  window.location.hash = tab === "summary" ? "" : tab;
}

export function commissionDetailFetchKey(id: string, userId: string) {
  return `${userId}:${id}`;
}
