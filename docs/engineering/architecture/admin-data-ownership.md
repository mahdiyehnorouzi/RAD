# Admin data ownership — decision memo

Status: recommendation. Not an accepted ADR. The code on this branch follows it and does not move fetch or mutations out of `useAdminWorkspace()`.

## Question

ADR-003 says each Admin feature should own a thin data-access layer. The routes already on `main` (reviews, help, messages, shape, products, categories, tags) keep fetch, cache, and mutations in one shell hook, `useAdminWorkspace()`, because sidebar badges, the Messages-to-Orders handoff, and the session epoch are cross-feature.

## Options

1. Keep the shell workspace as the only client cache. Feature routes own screens and local UI state, and call workspace methods.
2. Move each section’s fetch and mutations into `features/<section>/`, and leave the shell with auth plus the badge prefetch.

## Trade-off

Option 2 matches the wording of ADR-003. It also duplicates the resource gate, write epoch, and session cancellation unless those stay shared. Orders payment review and member permission writes go through that hook today. Splitting them in the same change as the new routes would mix a structural move with a cache redesign.

## Recommendation

Use option 1 for this branch. `/` stays the overview. Every other staff section is its own URL. `useAdminWorkspace()` remains the data owner until a later change extracts one section’s access behind the existing gate, with characterization tests for that section’s writes. Do not copy a second client cache into a feature.
