# UI inventory (RAD-165), shared primitives, and design-system work

Source check: `origin/main` plus this branch. Themes stay separate. Admin canvas and 12px radius are not the storefront canvas and 4px radius.

## Decision key

- **Share** only when two apps render the same behavior. ADR-005.
- **Keep local** when the theme, copy, or workflow differs.
- **Defer** when an unmerged branch owns the styling file.

| Family | Paths | Consumers | Decision |
|---|---|---|---|
| Admin button | `packages/ui/src/button.tsx` | Admin shell, features, and lists. Not storefront. | Keep as the Admin action control. Storefront keeps `components/ui/button-link.tsx` and `.button`. |
| Storefront button | `apps/storefront/components/ui/button-link.tsx`, `button-link.css` | Storefront links and actions | Keep local. |
| Search | `packages/ui/src/search-field.tsx` | Admin products, orders, commissions, tags, users | Admin-only. Do not wrap storefront catalog search. |
| Message composer | `packages/ui/src/message-composer.tsx`; storefront `components/making/customer-detail/customer-sidebar/message-composer.tsx` | Admin contact and commissions; storefront making | Keep local. Different workflows. |
| Stage meter | `packages/ui/src/stage-meter.tsx`; storefront wrapper `components/making/record/stage-meter.tsx` | Admin commissions and storefront commission cards | **Pilot already in production.** Two real consumers. No new package. |
| Unused exports | `packages/ui/src/action-button.tsx`, `vendor-badge.tsx`, `rad-banner.tsx` | None | Do not build on these. |
| Admin field | `components/admin-dialog.tsx` `Field`, `app/globals.css` `.field` | Admin forms | Keep local. This is the Admin form contract: 16px text, shared radius, oxide focus, `.field-error`. |
| Storefront fields | Per-feature CSS under `apps/storefront` | Checkout, account, collaboration | Keep local. |
| Stat tile | `components/admin-stat-tile.tsx` | Overview stats and Tags summary cards | Admin-local. Tags uses `onSelect`, so the control is a button. |
| Empty and loading | `admin-async-region.tsx`, `admin-list-chrome.tsx`; storefront `state-panel.tsx`, `skeleton.tsx` | Each app | Keep local. |
| Dialog | `components/admin-dialog.tsx` | Admin editors | Keep local. |

## Shared design-system foundation

`packages/ui/src/tokens.css` defines the semantic token contract for package components (`--rad-color-*`, `--rad-radius-control`, and `--rad-font-body`). Admin and Storefront import that contract while keeping their palette values in their own theme files. `packages/ui/.storybook/` previews the primitives with an Admin/Storefront theme switch. Use `npm run storybook --workspace @rad/ui` to open it.

Tailwind remains the utility layer for layout, spacing, and simple responsive composition. Keep component CSS for interaction states, complex selectors, animation, and styles where semantic class names make the structure easier to maintain. Migrate Storefront one feature at a time, removing the old rules only after checking the same states and breakpoints in the app and Storybook.

## Deferred

Product filter toggle and product-card open control in `features/products/admin-products.tsx` are still native buttons. Their geometry lives in `features/products/products-workspace.css`, which `origin/fix/admin-category-ui-regressions` (not merged, not an open PR) is editing. They stay native until that branch lands.

## RAD-163

Admin type tokens live on `apps/admin/app/globals.css` `:root` and match the sizes already in use: `--text-h1` (top bar), `--text-h2` (section headings), `--text-display` (overview greeting), `--text-h3` (panel headings), `--text-body` (16px, including fields so mobile browsers do not zoom), `--text-label`, `--text-helper`, `--text-caption`, `--text-button`. The dark-panel greeting stays at 29px because that size is a poster, not a section heading. Storefront keeps `styles/tokens.css`.

## RAD-161

`Field` in `components/admin-dialog.tsx` is the Admin form contract: a label wraps the control, `.field-hint` and `.field-error` (role `alert`) sit with it, and `globals.css` covers `:focus-visible`, `[aria-invalid="true"]`, and `:disabled`. Search stays `packages/ui` `SearchField`. Product-editor overrides in `products-workspace.css` stay local.

## RAD-167

This branch moves shell notice controls, selectable stat tiles, and the Tags identity card onto `@rad/ui` `Button`. It does not migrate storefront buttons.
