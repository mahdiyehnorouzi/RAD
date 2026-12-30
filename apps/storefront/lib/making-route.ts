/** Workshop API/listing is only for `/workshop` routes, not customer account/making. */
export function workshopRoute(pathname: string) {
  return /\/workshop(\/|$)/.test(pathname);
}

/** Only commission pages need periodic updates; other mounted MakingProviders
 * load once for their summaries and refresh on explicit actions. */
export function commissionPollingRoute(pathname: string) {
  return /^\/(?:fa\/|en\/)?(?:making|account\/making|workshop)(?:\/|$)/.test(
    pathname,
  );
}
