# Customer commission UX — after review

Captured from the redesigned customer commission page on `feat/rad-216-commission-ux`. Before shots stay in `docs/engineering/commission-ux/customer-design-review/`.

Widths in the names: `mobile-390` and `desktop-1440` are the review pair. Files marked `width-375`, `width-768`, or `width-1024` are the extra critical widths from the same walk.

## Milestones

| Milestone | Mobile | Desktop |
|---|---|---|
| 1 ثبت سفارش | [waiting](customer/customer-waiting-for-assignment-mobile-390.png) · [after registration](customer/customer-making-after-registration-mobile-390.png) | [waiting](customer/customer-waiting-for-assignment-desktop-1440.png) · [after registration](customer/customer-making-after-registration-desktop-1440.png) |
| 2 بررسی و گفتگو | [specification](customer/customer-specification-review-mobile-390.png) · [conversation](customer/customer-conversation-mobile-390.png) | [specification](customer/customer-specification-review-desktop-1440.png) · [conversation](customer/customer-conversation-desktop-1440.png) |
| 3 توافق نهایی | [quote](customer/customer-quote-review-mobile-390.png) | [quote](customer/customer-quote-review-desktop-1440.png) |
| 4 پیش‌پرداخت | [awaiting deposit](customer/customer-awaiting-deposit-mobile-390.png) · [receipt under review](customer/customer-receipt-under-review-mobile-390.png) | [awaiting deposit](customer/customer-awaiting-deposit-desktop-1440.png) · [receipt under review](customer/customer-receipt-under-review-desktop-1440.png) |
| 5 ساخت اثر | [production](customer/customer-making-production-mobile-390.png) · [delay](customer/customer-production-delay-mobile-390.png) | [production](customer/customer-making-production-desktop-1440.png) · [delay](customer/customer-production-delay-desktop-1440.png) |
| 6 رونمایی و تسویه | [reveal](customer/customer-artwork-reveal-mobile-390.png) · [settlement](customer/customer-final-settlement-mobile-390.png) | [reveal](customer/customer-artwork-reveal-desktop-1440.png) · [settlement](customer/customer-final-settlement-desktop-1440.png) |
| 7 آماده‌سازی و ارسال | [address](customer/customer-address-confirmation-mobile-390.png) · [tracking](customer/customer-shipment-tracking-mobile-390.png) | [address](customer/customer-address-confirmation-desktop-1440.png) · [tracking](customer/customer-shipment-tracking-desktop-1440.png) |
| 8 تحویل اثر | [delivery](customer/customer-delivery-confirmation-mobile-390.png) | [delivery](customer/customer-delivery-confirmation-desktop-1440.png) |

## Tabs, list, and registration

- Summary is the default on the detail shots above (status card, artist, money).
- Journey: [production mobile](customer/customer-making-production-mobile-390.png), [reveal mobile](customer/customer-artwork-reveal-mobile-390.png).
- Conversation: [mobile](customer/customer-conversation-mobile-390.png), [desktop](customer/customer-conversation-desktop-1440.png).
- Agreement and payment: [quote mobile](customer/customer-quote-review-mobile-390.png), [card transfer mobile](customer/customer-card-to-card-mobile-390.png).
- List: [mobile](customer/customer-making-list-mobile-390.png), [desktop](customer/customer-making-list-desktop-1440.png).
- Registration success: [mobile](customer/customer-registration-success-mobile-390.png), [desktop](customer/customer-registration-success-desktop-1440.png).

## Exceptions and empty states

These live under `states/`.

- [Empty list](states/missing-states/customer-list-empty-mobile-390.png)
- [List error](states/missing-states/customer-list-error-mobile-390.png)
- [Payment error](states/missing-states/customer-payment-error-mobile-390.png)
- [Refund pending](states/missing-states/customer-refund-pending-mobile-390.png)
- [Refund completed](states/missing-states/customer-refund-completed-mobile-390.png)
- [Reconciliation](states/missing-states/customer-reconciliation-mobile-390.png)
- [Dispute](states/missing-states/customer-dispute-blocking-mobile-390.png)
- [Voice](states/missing-states/customer-voice-playback-mobile-390.png)

Desktop twins use the same file name with `desktop-1440`.
