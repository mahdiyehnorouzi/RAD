# Commission UX audit and interface contract

Phase 7, step 1. Design discovery for RAD-216–220. This document records the current interface. It does not approve a visual redesign and it does not change business rules.

Parent: `feat/rad-194-commission-lifecycle` at `52c61ca853c98464ebce830bcfa2b8155b077a7f`.
Branch: `feat/rad-216-commission-ux`.
Live backlog acceptance criteria were read from the Backlog and Task Details sheets on 2026-12-13. The sheet was not updated.

Labels below are either **Observed** (present in the running code or a captured screen) or **Proposed** (a presentation mapping for a later, owner-approved design).

## Acceptance criteria this inventory prepares

- RAD-216: mobile and desktop designs for customer, artist, and manager; eight customer stages; a clear next action; waiting, error, declined, and unassigned states; stay with the existing design system.
- RAD-217: responsive admin cards and table; filters for category, artist, stage, payment, unread, delay, and unassigned; “awaiting my action”; permission-correct actions.
- RAD-218: a status-specific primary action; tabs for summary, conversation, quote, payment, making, shipping, and history; each role sees only authorized actions.
- RAD-219: the artist sees their own orders, the next action, handoff, and capacity; the manager sees every order and its exceptions; finance sees only finance actions.
- RAD-220: registration success and deep link, list and detail, a plain status and stage action, conversation, quote, payment, making, and tracking; RTL, mobile, and desktop.

## 1. Current screen inventory (observed)

Customer storefront, Persian RTL is the primary surface:

| Screen | Route | What it shows today |
|---|---|---|
| Studio landing | `/{locale}/studio` | Entry into a custom order |
| Registration form | `/{locale}/studio/start` | Idea, category, choices, policies, submit |
| Registration success | same route, after submit | Confirmation and “دیدن وضعیت سفارش” |
| My custom orders | `/{locale}/account/making` | Profile list of the customer’s commissions |
| Commission detail | `/{locale}/making/{id}` | Biography, conversation, specification, quote, payment, production, shipping |
| Making index | `/{locale}/making` | Process explainer, not a personal order |
| Notifications | `/{locale}/account/notifications` | Notice center, including commission deep links |
| Addresses | `/{locale}/account/addresses` | Address book used before shipment confirmation |

Artist, same storefront:

| Screen | Route |
|---|---|
| Workshop board | `/{locale}/workshop` |
| Assigned commission | `/{locale}/workshop/{id}` |
| Unassigned or former assignee | same detail route; the API withholds the order |

Admin:

| Screen | Route |
|---|---|
| Commission list and detail | `/commissions` with hash `#commissions/{id}` |
| Detail tabs | summary, files, messages, history, production, and, when permitted, decision, assignment, payments, agreement, notifications |

There is no separate artist application and no separate commission URL per tab. Detail state lives in the hash and in client tab state.

## 2. Route inventory (observed)

Storefront pages that participate in this experience:

- `apps/storefront/app/[locale]/studio/page.tsx`
- `apps/storefront/app/[locale]/studio/start/page.tsx`
- `apps/storefront/app/[locale]/making/page.tsx`
- `apps/storefront/app/[locale]/making/[id]/page.tsx`
- `apps/storefront/app/[locale]/account/making/page.tsx`
- `apps/storefront/app/[locale]/account/notifications/page.tsx`
- `apps/storefront/app/[locale]/workshop/page.tsx`
- `apps/storefront/app/[locale]/workshop/[id]/page.tsx`

Admin:

- `apps/admin/app/(studio)/commissions/page.tsx` renders `CommissionsPage`, which mounts the commission workspace inside the admin shell.

API commands that the screens call, and that a redesign must keep server-owned:

- `POST /commissions`
- `POST /admin/commissions/:id/commands` (`assign`, `start_review`, `decide`, `cancel`)
- `POST /commissions/:id/negotiation`
- `GET/POST /commissions/:id/payments` and receipt review
- `GET/POST /commissions/:id/production`
- notification list and read state

## 3. Component inventory (observed)

Customer:

- `features/studio/custom-designer/custom-designer.tsx` and `sent-notice.tsx`
- `components/making/customer-detail/customer-detail.tsx`
- `components/making/customer-detail/commission-payment-panel.tsx`
- `components/making/customer-detail/commission-production-panel.tsx`
- `components/account` profile list via `ProfileExperience`
- `lib/making/helpers.ts` for the customer biography copy

Artist:

- `components/workshop/workshop-board/workshop-board.tsx`
- `components/workshop/workshop-board/group-commissions.ts`
- the same making detail and production panel, with maker actions

Admin, mostly one file:

- `apps/admin/components/admin-commissions.tsx` (list, filters, detail, messages, agreement, history, finance)
- `apps/admin/components/commission-production-panel.tsx`
- `apps/admin/components/commission-notification-panel.tsx`
- `apps/admin/lib/commission-detail-tabs.ts`
- `apps/admin/lib/admin-data.ts` (`commissionStageLabels`, queue types)

Shared package already used by admin commissions:

- `packages/ui`: `Button`, `AdminSearchField`, `AdminMessageComposer`, `StageMeter`

## 4. Existing design-system tokens (observed)

Storefront (`apps/storefront/styles/tokens.css`) and admin (`apps/admin/app/globals.css`) share the IRANYekanX, Vazirmatn, Tahoma stack. They do not share a palette or radius scale.

| Token | Storefront | Admin |
|---|---|---|
| Canvas | `#eee7dc` | `#efe8d9` |
| Paper | `#f7f2e9` | `#f8f3e8` |
| Ink | `#18231f` | `#17382d` (`--mineral` matches) |
| Accent | `--clay` / `--moss` `#263d34`, focus `#8a4938` | `--oxide` `#a85a40` |
| Sand | `#cbb892` | `#cbb892` |
| Line | `#d6cfc3` | `#ddd2bb` |
| Muted | `#6f726b` | `#73766d` |
| Success | none at the token layer | `#dce5d8` |
| Radius | `4px` | `8 / 12 / 18px` |
| Shadow | kiln glow on steppers only | `0 2px 10px rgb(23 56 45 / 6%)` |
| Body | 17px desktop, 16px phone, leading 1.8 | 16px |
| Weights | 400, 500 | 400, 500, 600, 700 |
| Display voices | `--font-hand` Aref Ruqaa, `--font-pen` Caveat | not used |

Storefront breakpoints are custom media: phone max 600, tablet max 900, desktop min 901, wide min 960. Page padding is `--page: clamp(1.25rem, 5vw, 5rem)`. Header is 68px, 60px on phone.

Admin buttons, search, dialogs, and the stage meter already live in `@rad/ui` or `admin-dialog`. Commission-specific layout is still largely local CSS inside the admin commission view and the storefront making/workshop styles. A later redesign should reuse those primitives. It should not invent a third palette.

Commission-specific duplication already visible in source: the customer biography uses warm stage names in `STAGE_LABEL`, while the admin list uses a shorter operational set in `commissionStageLabels` for the same stage ids. Lifecycle phases in `packages/types/src/commission-lifecycle.ts` are a third vocabulary (`submitted`, `review`, `quote`, `deposit`, `making`, `balance`, `fulfillment`, `delivered`, `declined`, `cancelled`). The customer production panel also renders some raw decision words such as `rejected`.

## 5. Screenshot archive

Full-page PNGs are written by `e2e/specs/12-commission-ux-capture.spec.ts` against the disposable E2E stack (embedded Postgres, mock Zarinpal, SMS test mode). They are stored under:

- `docs/engineering/commission-ux/screenshots/customer/`
- `docs/engineering/commission-ux/screenshots/admin/`
- `docs/engineering/commission-ux/screenshots/artist/`
- `docs/engineering/commission-ux/screenshots/design-system/`

Primary captures are 390 and 1440. Screens marked critical in the spec also include 375, 768, and 1024. Persian RTL is the default. Representative LTR files use the `-ltr` name. The card-to-card receipt order is a second disposable commission whose deposit phase was prepared in that database so the receipt UI could be rendered without a second full registration. The registration, conversation, quote, production, and delivery captures are the real UI path.

The capture run wrote 141 PNGs, about 49MB. Every frame stayed within 1px of the viewport width, so this pass did not find a horizontal overflow regression. The machine-readable index is `screenshot-manifest.jsonl`. The linked index is `SCREENSHOT-INDEX.md`.

What those frames show, beyond the source inventory:

- Registration success is a single warm screen: «ایده‌ت رسید :)», then a link to the order. It does not yet show the eight milestones.
- The customer detail stacks a ten-step biography (مرحله ۴ از ۱۰ at deposit) above payment and production. The same order is also described by the lifecycle phase.
- The admin list at 1440 is still one card column. The other half of the page says to pick an order. The card shows both «نیاز به بررسی» and «طرح ارسال شد», plus a ten-step meter. Search and the operational queue are present. Category, artist, payment, and unread filters are not.
- The artist workshop at 390 stacks three queues. Only «نیاز به اقدام من» had the new order. «در انتظار مشتری» and «مرحله تولید» were empty and still occupied the page. The card does not show capacity or deposit state.
- Card-to-card instructions, receipt review, rejection, delay, and the amendment proposal are real panels on the same pages, not separate routes.

## 6. Screenshot index

See `screenshot-manifest.jsonl` after the capture run. Each line has `file`, `lifecycle`, `url`, `width`, `dir`, and horizontal `overflow` in pixels. A human index of the intended frames:

| File stem | Lifecycle shown |
|---|---|
| `customer-studio-start`, `customer-studio-category`, `customer-registration-success` | registration, phase `submitted` |
| `customer-making-list`, `customer-making-after-registration` | `submitted`, waiting for the artist |
| `customer-conversation` | review conversation with an image |
| `customer-specification-review`, `customer-specification-revision` | specification review and a change request |
| `customer-quote-review`, `customer-quote-negotiation`, `customer-quote-acceptance` | quote |
| `customer-awaiting-deposit`, `customer-online-payment`, `customer-deposit-verified` | deposit, mock gateway |
| `customer-card-to-card`, `customer-receipt-upload`, `customer-receipt-under-review`, `customer-receipt-rejected` | deposit, card transfer |
| `customer-making-production`, `customer-production-delay`, `customer-amendment` | making, with delay and a price amendment |
| `customer-artwork-reveal`, `customer-final-settlement` | balance |
| `customer-address-confirmation`, `customer-shipment-tracking`, `customer-delivery-confirmation`, `customer-damage-report` | fulfillment and delivered |
| `customer-notifications` | notice center |
| `admin-commission-list`, `admin-commission-search`, `admin-commission-summary` | list and summary |
| `admin-commission-messages`, `agreement`, `history`, `production`, `notifications` | detail tabs |
| `admin-receipt-review`, `admin-receipt-rejected` | finance receipt review |
| `admin-commission-viewer` | viewer role, no write actions |
| `artist-workshop`, `artist-commission-assigned`, `artist-commission-unassigned` | assignment permission |
| `artist-production-timeline`, `artist-progress-upload`, `artist-delay`, `artist-quality`, `artist-reveal`, `artist-packaging`, `artist-shipment` | maker production actions |

Frames that the current UI does not expose as their own screen, so they are not separate PNGs: a private staff-note composer, a dedicated unread-message filter, a dispute form used as a blocking case, a refund workspace, and a reconciliation queue with a live ambiguous payment. Those gaps are recorded in section 16.

## 7. Current customer journey (observed)

1. The customer writes an idea at `/studio/start`, picks a category and choices, accepts policies, and submits.
2. Success offers a deep link to `/making/{id}`. The order is also listed at `/account/making`.
3. The detail page tells the story with `STAGE_LABEL` and `situationFor`: what happened, who moves next, and a short next sentence.
4. Conversation is on the same page. The customer can attach a file and, where the browser allows, a voice note.
5. The artist submits a specification JSON. The customer accepts it or requests a change with a reason.
6. The artist submits a quote. The customer accepts it or asks for another quote. Acceptance is the financial agreement.
7. The customer pays the deposit online through the mock gateway, or by card-to-card receipt. A receipt stays “under review” until finance verifies or rejects it. Production stays blocked until the deposit is verified.
8. Production updates, photographs, delays, and amendments appear on the same detail page.
9. After reveal and settlement, the customer pays the balance, confirms an address, then sees tracking.
10. Delivery confirmation opens damage reporting. Notifications deep-link back to the order.

The page currently stacks biography, conversation, agreement, money, and production in one scroll. The customer can answer “what now?” from `situationFor`, but payment, production, and shipping compete with that answer.

## 8. Current artist journey (observed)

`/workshop` groups the artist’s commissions into three columns: needs the artist, waiting on the customer, and everything else (production or archive). The board does not separately show workload, remaining capacity, leave, or “awaiting verified deposit”.

The assigned detail is where the artist submits the specification and quote, starts production, uploads progress, reports a delay, proposes an amendment, records quality control, reveals the piece, requests settlement, marks packaging, and dispatches. An artist who is not the assignee does not receive the order. Finance actions stay off this page. Capacity is edited by a manager from the admin artist tools, not from the workshop board.

## 9. Current manager and finance journey (observed)

`/commissions` opens on the list. Search matches name, customer, or code. An operational queue select loads `/commissions/production/queue?bucket=…` for production, delay, pause, manager attention, reveal, settlement, packaging, dispatch, delivery issues, and completion. Stage chips appear only for stages that already have rows. There is no category filter, artist filter, payment-status filter, or unread filter.

Opening a card sets `#commissions/{id}`. Tabs come from `commissionDetailTabs`: summary, files, messages, history, and production for everyone who can open the page; decision only in early review; assignment only with `commission.assign`; payments only with a finance permission; agreement only with `commission.write`; notifications only when the reader may see them.

Finance can review, reject, and verify receipts. The messages composer always sends `internal: false`. The hook accepts an internal flag, but the screen never offers a private staff note. Viewer can open the record and cannot run write, assign, or finance actions.

## 10. Lifecycle-to-UI action matrix (observed states, proposed milestone labels)

Backend phases stay as stored. The eight names in the last column are a presentation map only.

| Phase | Admin stage family | Customer-visible stage copy | Who acts | Primary action | Financial guard | Proposed milestone |
|---|---|---|---|---|---|---|
| `submitted` | `design_submitted` | طرح به دست ما رسید | artist or manager | assign, start review | none | 1. Registration |
| `review` | `feasibility` | بررسی اینکه می‌شود ساخت | artist, customer in conversation | specification, or decline | none | 2. Review and conversation |
| `quote` | `quote` | قیمت و زمان ساخت | artist, then customer | submit quote, accept or request another | quote not yet accepted | 3. Final agreement |
| `deposit` | `approval_deposit` | تأیید شما و پیش‌پرداخت | customer, then finance for receipts | pay or upload receipt; finance verifies | `productionAllowed` is false until verified deposit | 4. Deposit |
| `making` | `making`, `pre_kiln`, `firing` | در حال ساخت / قبل از کوره / پخت | artist | progress, delay, amendment, quality | production allowed only after deposit | 5. Production |
| `balance` | `reveal` | دیدن کار تمام‌شده | artist, then customer | reveal, request settlement, pay balance | shipping stays blocked until balance is verified | 6. Reveal and settlement |
| `fulfillment` | `shipping` | بسته‌بندی و ارسال | customer, then artist | confirm address, package, dispatch | `shippingAllowed` | 7. Packaging and shipping |
| `delivered` | `complete` | کار تمام شد | customer, manager | confirm delivery, damage, complete when unblocked | damage can block completion | 8. Delivery and completion |
| `declined` | `declined` | این طرح ساخته نمی‌شود | none | customer may start a new design | no charge | exception, stays declined |
| `cancelled` | — | — | manager | cancel command | refunds stay finance-owned | exception, stays cancelled |

Overlays that must stay visible without replacing the phase: `blocked`, `reconciliation` / `requires_reconciliation`, payment `under_review` / `rejected` / `refunded`, shipment `not_ready | ready | dispatched | delivered`, open amendments, delays, damage cases, and SLA notices. Amounts at the customer boundary are integer toman. Quote lines are stored as IRR rial.

Notifications already exist for registration, assignment, specification, quote, deposit, production start, delay, amendment, reveal, settlement, dispatch, delivery, and damage. A redesign may surface them. It may not change when they are written.

## 11. Permission matrix (observed)

From `ADMIN_ROLE_PERMISSIONS`:

| Permission | Owner | Manager | Editor | Viewer | Finance |
|---|---|---|---|---|---|
| `commission.read` | yes | yes | no | no | yes |
| `commission.write` | yes | yes | no | no | no |
| `commission.assign` | yes | yes | no | no | no |
| `commission.artist.manage` | yes | yes | no | no | no |
| `commission.finance.review` | yes | no | no | no | yes |
| `commission.finance.refund` | no | no | no | no | yes |
| `commission.finance.reconcile` | no | no | no | no | yes |

Owner can review finance but cannot refund or reconcile. Editor has no commission permission. The assigned artist uses storefront workshop authorization, not these admin permissions. A former assignee loses the production record. Customer ownership is checked on the API. The UI hides some tabs; the API still rejects the command. A redesign must keep both.

## 12. Recommended shared components (proposed, from existing pieces)

Reuse, do not redraw:

- Storefront buttons, fields, and the kiln stepper already used by studio and checkout.
- `@rad/ui` `Button`, `AdminSearchField`, `StageMeter`, `AdminMessageComposer`.
- `ConfirmDialog` and `DialogShell`.
- `STAGE_LABEL` / `situationFor` as the customer voice. Admin may keep shorter operational labels, but the two should name the same stage.
- Server financial summary and production timeline. Do not recompute money in the client.

New shared pieces, only after the visual design is approved: one status cluster (phase, who acts, exception), one next-action bar, one money summary, and one responsive record list that can be cards or a table. They should consume the existing tokens of the surface they sit on.

## 13. UX problems, ranked (observed unless marked proposed)

1. The customer detail is one long stack. Payment, production, conversation, and the biography all compete, so the next action is not visually primary. Confirmed by the component structure of `customer-detail.tsx` plus the payment and production panels.
2. Three vocabularies describe one order: lifecycle phase, admin stage label, and customer stage label. Amendment records also show the raw word `rejected`.
3. Admin list is cards only. There is no table, and there is no filter for category, artist, payment status, unread, or “awaiting my action”. Search and the production queue exist. Unassigned is a badge on the card, not a filter.
4. The admin list does not use the desktop width. At 1440 the captured list is a single card beside an empty “select an order” pane. The 141 captured frames did not overflow horizontally. Phase 5’s scrollWidth checks in specs 09–11 must stay, because this capture records the current pages and does not replace those assertions.
5. The artist workshop has three buckets and no capacity, leave, deposit-waiting, or overdue column. Capacity is an admin artist setting.
6. Private staff notes are not a control. The only message send path passes `internal: false`.
7. Specification and quote editing are raw JSON and rial inputs on the artist page. The customer then sees a warmer summary. The artist form does not match the customer voice.
8. Receipt, reconciliation, and refund language is precise and necessary, but it sits in the same scroll as the handmade-object story.
9. Registration success, the list, and the detail do not share one milestone rail. The customer biography has ten stages; the requested customer story has eight. Both can remain if the eight are only a summary of the ten.
10. English LTR is supported by `?lang=en`, but the primary design and the longest strings are Persian. Long stage sentences will wrap tightly at 375.

## 14. Proposed information architecture

Do not collapse phases. Present them.

Customer detail, top to bottom on mobile and as a summary plus sections on desktop:

1. Summary: piece, artist, the eight-milestone position, the underlying stage in customer language, who must act, and the expected window.
2. One primary action for the current phase.
3. Conversation.
4. Specification and quote, including revision history.
5. Payments: paid, remaining, method, receipt state, refund state.
6. Production: timeline, photos, delay, amendment.
7. Shipping and delivery.
8. History, quieter.

Exceptions (dispute, delay, rejected receipt, reconciliation) stay inside the section they block and keep the phase name visible.

Admin detail uses the same seven sections the acceptance criteria name: summary, conversation, quote, payments, production, shipping, history. Notifications and SLA sit in history or a compact summary flag, not as an eighth destination, unless the existing notifications tab must remain for staff who already deep-link to it. Assignment stays a summary action for roles with `commission.assign`.

Artist workspace stays a board of “mine”, with the same detail sections and without finance or assignment of other artists.

## 15. Proposed mobile and desktop layout

Mobile, 390 primary, also checked at 375:

- One column. Summary and the primary action stay above the fold.
- No horizontal stage table. Milestones are a vertical or wrapping rail.
- Conversation composer sticks only if it does not cover the action or the last message. Phase 5 overflow protection stays: document scroll width within 1px of the viewport.
- Touch targets at least 44px. Persian lines wrap; identifiers can shrink, sentences cannot overflow.

Tablet 768 and 1024:

- Admin list may become a table only when the row fits. Below that, the current card is the right pattern.
- Detail can show summary beside the active section once 1024 has room.

Desktop 1440:

- Admin: list or table on one side, detail on the other, matching the current split, with filters that wrap instead of a fixed toolbar.
- Customer: a readable measure for the story, with money and the next action in a side column that does not duplicate the biography.
- Artist: three columns may remain if each column is a real queue. Empty columns should not dominate.

## 16. Missing interface states (observed gaps)

These states exist in the backend or in acceptance criteria and are not a dedicated, designed screen today:

- Unassigned as a filterable queue, distinct from the card badge.
- Awaiting my action, for manager, artist, and finance separately.
- Unread as a list filter. Unread is only a class on a message.
- Private staff notes.
- A customer-facing declined and cancelled page that uses the same milestone frame. Declined copy exists; cancelled is mostly the phase.
- Reconciliation and refund as first-class customer explanations. Finance tools exist; the customer sees status text inside the payment panel.
- Artist capacity, leave, and workload. The profile has capacity and availability; the workshop does not show remaining capacity.
- Blocking dispute as its own customer state. Damage reporting exists after delivery. A production dispute is a case inside the production panel.
- Empty list, load error, and retry exist for the admin list (`auth-error-state`, `admin-loading`). The customer list empty state is quieter and was not the focus of the seeded capture.

## 17. Source files for every screen

| Screen | Source |
|---|---|
| Registration | `features/studio/custom-designer/custom-designer.tsx`, `sent-notice.tsx`, `app/[locale]/studio/start/page.tsx` |
| Customer list | `app/[locale]/account/making/page.tsx`, `components/account` |
| Customer detail | `app/[locale]/making/[id]/page.tsx`, `components/making/customer-detail/customer-detail.tsx` |
| Payment | `commission-payment-panel.tsx` |
| Production and shipping | `commission-production-panel.tsx` |
| Customer copy | `lib/making/helpers.ts` |
| Workshop | `components/workshop/workshop-board/*`, `app/[locale]/workshop/` |
| Notifications | `app/[locale]/account/notifications/page.tsx` |
| Admin list and detail | `components/admin-commissions.tsx`, `lib/commission-detail-tabs.ts`, `lib/admin-data.ts` |
| Admin production | `components/commission-production-panel.tsx` |
| Admin notifications | `components/commission-notification-panel.tsx` |
| Permissions | `packages/types/src/admin-permissions.ts` |
| Lifecycle contract | `packages/types/src/commission-lifecycle.ts` |
| Tokens | `apps/storefront/styles/tokens.css`, `apps/admin/app/globals.css` |

## 18. Implementation sequence for a later approved design (proposed)

Do this only after the owner approves mobile and desktop visuals. Do not start it in this step.

1. RAD-216: write the interface contract in types the UI already shares. Map the eight milestones onto existing phases. Add no state machine. Specify the one primary action per role and phase, and the empty, waiting, error, declined, and unassigned presentations.
2. RAD-220: apply that contract to registration success, the customer list, and the customer detail, reusing storefront tokens and `situationFor`. Keep payment, receipt, and production behavior.
3. RAD-217: add the missing list filters and a responsive table/card switch on the existing `/commissions` route. Keep search and the production queue.
4. RAD-218: reshape admin and artist detail into the seven sections, with tab visibility still driven by `commissionDetailTabs` and the API still enforcing commands.
5. RAD-219: extend the workshop board with the artist’s real queues and capacity read model. Keep manager and finance actions in admin.

Each of those steps needs its own browser pass at 375, 390, 768, 1024, and 1440, in RTL and a sample LTR, without weakening the Phase 5 overflow assertions.

## Boundary

This branch holds the inventory and the capture spec. It does not redesign the UI, change an accepted agreement, weaken authorization, replace lifecycle phases, merge PR #230, deploy, or send a real notification.
