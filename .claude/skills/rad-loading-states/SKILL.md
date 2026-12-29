---
name: rad-loading-states
description: >-
  Add consistent loading skeletons and pending UI for RAD storefront and admin.
  Use `@rad/ui` Skeleton primitives when building new UI; mirror layout shapes
  while data is fetching. Apply when implementing API-backed screens, fixing
  layout shift, or auditing missing `loading` / `aria-busy` states.
---

# RAD loading states

## Primitives (`@rad/ui`)

- `Skeleton` — single shimmer block; size via `className` / `style`.
- `SkeletonScreen` — wraps placeholders with `role="status"`, `aria-busy="true"`. Pass a translated `label`.
- `CardListSkeleton` — default list of card-shaped placeholders (`count` prop).

Storefront legacy globals (`.skeleton`, `.skeleton-card`) remain in `apps/storefront/components/ui/skeleton.tsx` for older screens. **New work:** import from `@rad/ui` (admin already does).

Admin: reuse `AdminAsyncRegion` with `skeleton="rows"` where it exists; otherwise `CardListSkeleton` from `@rad/ui`.

## Rules

1. **Match the loaded layout** — skeleton blocks should mirror headings, rows, images, and action areas (same grid/flex, approximate heights).
2. **One busy region per view** — avoid nested `aria-busy` unless a sub-panel loads independently.
3. **Distinguish states** — `loading` (never loaded), `refreshing` (stale data visible), `error` + retry, empty (loaded, zero rows). Do not show skeleton for empty.
4. **No fake content** — placeholders only; never invented IDs, prices, or names.
5. **Reduced motion** — `@rad/ui` skeleton CSS respects `prefers-reduced-motion`.

## Checklist (per screen)

- [ ] Initial fetch shows skeleton (not blank or spinner-only) unless data is synchronously available
- [ ] Retry leaves prior data or shows skeleton explicitly
- [ ] Mobile and desktop layouts both covered
- [ ] Design-system controls still used in the loaded state (`Button`, `TextField`, etc.)

## Related

- Design system: `docs/engineering/architecture/design-system.md`, RAD-234 guard `scripts/check-design-system-primitives.cjs`
- Admin orders / commissions pattern: list skeleton + master–detail layout