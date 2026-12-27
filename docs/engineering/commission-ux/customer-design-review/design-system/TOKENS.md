# Storefront design tokens used by the commission experience

Observed from `apps/storefront/styles/tokens.css` and `apps/storefront/components/ui/button-link.css`. These are the current RAD OBJECT storefront values. This packet does not introduce a new palette.

## Color

| Token | Value | Use |
|---|---|---|
| `--canvas` | `#eee7dc` | Page background |
| `--paper` | `#f7f2e9` | Cards, light buttons |
| `--ink` | `#18231f` | Text |
| `--clay` / `--moss` | `#263d34` | Primary buttons, links |
| `--sand` | `#cbb892` | Warm accent |
| `--muted` | `#6f726b` | Secondary text |
| `--line` | `#d6cfc3` | Borders and dividers |
| `--focus` | `#8a4938` | Focus |

## Typography

Font stack: `"IRANYekanX", "Vazirmatn", Tahoma, sans-serif`.

Weights in the storefront token set: 400 and 500. Buttons use 500.

| Token | Desktop | Phone (max 600px) |
|---|---|---|
| `--text-body` | 17px | 16px |
| `--text-button` | 0.95rem | buttons drop to 0.82rem inside `.actions` |
| `--text-label` | 0.68rem | same |
| `--text-caption` | 0.72rem | same |
| `--text-eyebrow` | 0.8rem | same |
| `--text-h3` | clamp(1.15rem, 1.7vw, 1.45rem) | clamp(1rem, 4.8vw, 1.15rem) |
| `--text-h2` | clamp(1.85rem, 2.8vw, 2.5rem) | clamp(1.45rem, 6.5vw, 1.75rem) |
| `--leading-body` | 1.8 | 1.85 |

Display voices that are not used on the commission pages: `--font-hand` Aref Ruqaa, `--font-pen` Caveat.

## Spacing, radius, breakpoints

- `--page`: clamp(1.25rem, 5vw, 5rem)
- `--section`: clamp(7.5rem, 12vw, 12rem), phone clamp(4.5rem, 20vw, 6rem)
- `--field-gap`: 0.375rem
- `--field-stack`: 1rem
- `--radius`: 4px
- `--header-height`: 68px, 60px on phone
- Phone max 600, tablet max 900, desktop min 901

Buttons are tighter than the token radius: `border-radius: 2px`, `min-height: 52px`, padding inline 1.75rem. On a phone, action-row buttons use min-height 44px. Fill is `--moss` with `--paper` text. Outline is a bottom border in `--moss`. No shadow.

## What the reference screens show

- `storefront-studio-landing` is the custom-order landing, the warm paper page the registration flow starts from.
- `storefront-registration-form` is the current idea field.
- `storefront-account-shell` is the account navigation the commission list sits inside.

Status on a commission is a sentence plus a ten-step biography, not a separate badge component. Cards are paper panels on the canvas. Inputs are underlined fields in the same line color. Dialogs are not part of the customer commission page; confirmation is inline. Navigation is the storefront header plus the account side list.
