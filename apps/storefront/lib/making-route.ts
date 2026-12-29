/** Workshop API/listing is only for `/workshop` routes, not customer account/making. */
export function workshopRoute(pathname: string) {
  return /\/workshop(\/|$)/.test(pathname);
}
