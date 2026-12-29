# RAD design-system foundation

## Ownership

- `packages/ui` is the shared home for UI primitives and their semantic token contract.
- App themes own their palette and typography values. Admin and Storefront keep different colors, type scales, and radii where their visual systems differ.
- Feature-specific workflows and components stay in the owning app. A component enters `packages/ui` when at least two current consumers need the same behavior, per ADR-005.
- **RAD-234:** `@rad/ui` is mandatory for shared primitives (Button, Tabs, NativeSelect, TextArea, FileInput, SearchField, StageMeter, MessageComposer). Do not ship raw `<select>`, `<textarea>`, or `<input type="file">` in feature folders. CI runs `scripts/check-design-system-primitives.cjs` on changed UI files in pull requests.
- Storybook lives with `packages/ui`, so it previews the shared primitives outside either app shell. Use the Admin/Storefront toolbar to inspect both theme mappings.

## Tokens

Import `@rad/ui/tokens.css` once from each app's global stylesheet. It exposes semantic roles such as `--rad-color-surface`, `--rad-color-text`, `--rad-color-accent`, `--rad-color-border`, `--rad-radius-control`, and `--rad-font-body`. Each app maps these roles from its existing theme variables. Components in `packages/ui` should consume the semantic roles and keep a fallback for isolated rendering.

Add a token only when it names a reusable design role. Keep one-off measurements and feature-specific colors inside their owning feature.

## Styling direction

- Use Tailwind utilities for layout, spacing, flex/grid composition, and straightforward responsive rules.
- Keep CSS beside a component when it expresses interaction states, pseudo-elements, animation, or a multi-state visual pattern more clearly than a long utility string.
- Use CSS Modules when a component needs isolated selectors but does not need a reusable shared primitive.
- Keep app resets, fonts, breakpoints, and theme declarations in each app's global/theme stylesheets.
- Migrate one feature at a time. Check its mobile and desktop states, loading and disabled states, focus behavior, and overflow before removing its previous selectors.

## Storybook

Run `npm run storybook --workspace @rad/ui` from the repository root. Build the static preview with `npm run build-storybook --workspace @rad/ui`. Stories should cover the component's common variants and important states, use the app's real Persian labels where appropriate, and avoid coupling to business services.
